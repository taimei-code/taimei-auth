import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  activateMfaTotp,
  consumeRecoveryCode,
  consumeTotpTimestep,
  findMfaTotp,
  insertMfaTotpEnrollment,
  insertRecoveryCodes,
  listUnusedRecoveryCodes,
} from "../repositories/mfa-totp";
import { createSeed } from "../testing/seed";
import { runInTransaction } from "../transaction";

const { seedUser, cleanup } = createSeed("mfa-race-");

const insert = (userId: string, enrollmentId = "e-1") =>
  runInTransaction((tx) =>
    insertMfaTotpEnrollment(tx, {
      userId,
      enrollmentId,
      secretCiphertext: "ct",
      secretIv: "iv",
      keyVersion: 1,
    }),
  );

const codeRow = (userId: string, index: number) => ({
  id: `${String(index).padStart(2, "0")}-${crypto.randomUUID()}`,
  userId,
  codeCiphertext: `code-ct-${index}`,
  codeIv: "iv",
  keyVersion: 1,
});

const registered = async (suffix: string): Promise<string> => {
  const { id } = await seedUser(suffix);
  await insert(id);
  return id;
};

const activated = async (suffix: string): Promise<string> => {
  const id = await registered(suffix);
  await activateMfaTotp(id, "e-1", 100);
  return id;
};

const winners = async (writes: Promise<boolean>[]) =>
  (await Promise.all(writes)).filter(Boolean).length;

describe("mfa_totp repository の並行の決着", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("同時の登録は 1 つだけが書け、行は勝った方の enrollment_id", async () => {
    const { id } = await seedUser("insert");

    const results = await Promise.all([insert(id, "a"), insert(id, "b")]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await findMfaTotp(id))?.enrollmentId).toBe(results[0] ? "a" : "b");
  });

  test("同時の有効化は 1 つだけが通り、last_used_timestep は勝った方の値", async () => {
    const id = await registered("activate");

    const results = await Promise.all([
      activateMfaTotp(id, "e-1", 101),
      activateMfaTotp(id, "e-1", 102),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    const row = await findMfaTotp(id);
    expect(row?.verifiedAt).not.toBeNull();
    expect(row?.lastUsedTimestep).toBe(results[0] ? 101 : 102);
  });

  const consume = (userId: string, timestep: number, enrollmentId = "e-1") =>
    consumeTotpTimestep({ userId, enrollmentId, timestep });

  test("識別子が違う有効化は書かず、未有効の行の timestep は消費できない", async () => {
    const id = await registered("unverified");

    expect(await activateMfaTotp(id, "e-stale", 100)).toBe(false);
    expect((await findMfaTotp(id))?.verifiedAt).toBeNull();
    expect(await consume(id, 200)).toBe(false);
  });

  test("timestep は増える向きに 1 回だけ消費でき、同じ値と過去の値と識別子が違う登録は拒み、同時の消費は 1 つだけが通る", async () => {
    const id = await activated("timestep");

    expect(await consume(id, 101, "e-stale")).toBe(false);
    expect(await consume(id, 101)).toBe(true);
    expect(await consume(id, 101)).toBe(false);
    expect(await consume(id, 99)).toBe(false);
    expect(await winners([consume(id, 102), consume(id, 102)])).toBe(1);
  });

  test("同じリカバリーコードの同時の消費は 1 つだけが通り、未使用の一覧から消える", async () => {
    const id = await activated("recovery");
    await runInTransaction((tx) => insertRecoveryCodes(tx, [codeRow(id, 0), codeRow(id, 1)]));
    const [first] = await listUnusedRecoveryCodes(id);
    const consume = () => consumeRecoveryCode(id, first.id);

    expect(await winners([consume(), consume()])).toBe(1);
    expect(await consume()).toBe(false);
    expect(await listUnusedRecoveryCodes(id)).toHaveLength(1);
  });
});
