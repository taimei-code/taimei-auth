import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type PasskeyToSave, passkeyToSave } from "../../src/passkey/__tests__/helpers";
import { runWithRequestPool } from "../client";
import {
  findPasskeyByCredentialId,
  generatePasskeyId,
  insertPasskey,
  listPasskeys,
  recordPasskeyUse,
} from "../repositories/passkey";
import { deleteUser } from "../repositories/user";
import { createSeed } from "../testing/seed";

const seed = createSeed("passkey-table-test-");
beforeEach(seed.cleanup);
afterAll(seed.cleanup);

const seedUser = async (name: string) => (await seed.seedUser(name)).id;

const insert = (userId: string, passkey: PasskeyToSave = passkeyToSave()) =>
  insertPasskey({ id: generatePasskeyId(), userId, ...passkey });

const insertMany = async (userId: string, count: number) => {
  for (let i = 0; i < count; i++) await insert(userId);
};

describe("パスキーの保存", () => {
  test("保存したパスキーが、その user の一覧に、保存した値と登録日時を持ち、最後に使った日時の無いパスキーとして 1 つ出る", async () => {
    const owner = await seedUser("owner");
    const passkey = passkeyToSave();

    await insert(owner, passkey);

    const listed = await listPasskeys(owner);
    expect(listed).toHaveLength(1);
    const [only] = listed;
    expect(only).toMatchObject({
      credentialId: passkey.credentialId,
      counter: passkey.counter,
      aaguid: passkey.aaguid,
      transports: passkey.transports,
      lastUsedAt: null,
    });
    expect([...(only?.publicKey ?? [])]).toEqual([...passkey.publicKey]);
    expect(only?.createdAt).toBeInstanceOf(Date);
  });

  test("同じ credential の id のパスキーを同時に 2 回保存すると、片方だけが保存されたと返り、一覧には 1 つだけ出る", async () => {
    const owner = await seedUser("owner");
    const passkey = passkeyToSave();

    const results = await Promise.all([insert(owner, passkey), insert(owner, passkey)]);

    expect(results.filter((result) => typeof result !== "string")).toHaveLength(1);
    expect(await listPasskeys(owner)).toHaveLength(1);
  });

  test("user を消すと、その user の一覧からパスキーが消え、同じ credential の id を別の user で保存できる", async () => {
    const owner = await seedUser("owner");
    const next = await seedUser("next");
    const passkey = passkeyToSave();
    await insert(owner, passkey);

    await deleteUser(owner);

    expect(await listPasskeys(owner)).toEqual([]);
    expect(await insert(next, passkey)).toMatchObject({ userId: next });
  });

  test("上限に達した user の保存は、credential の id が自分かほかの user の保存済みなら上限でなく「登録済み」で拒まれる", async () => {
    const full = await seedUser("full");
    const other = await seedUser("other");
    const own = passkeyToSave();
    const others = passkeyToSave();
    await insert(other, others);
    await insert(full, own);
    await insertMany(full, 9);

    expect(await insert(full, own)).toBe("CredentialTaken");
    expect(await insert(full, others)).toBe("CredentialTaken");
    expect(await listPasskeys(full)).toHaveLength(10);
  });

  const queriesForSaving = (userId: string, passkey: PasskeyToSave) =>
    runWithRequestPool(process.env.DATABASE_URL ?? "", async (pool) => {
      try {
        const queried = spyOn(pool, "query");
        const refusal = await insert(userId, passkey);
        return [refusal, queried.mock.calls.length];
      } finally {
        await pool.end();
      }
    });

  test("保存が上限、「登録済み」、user の不在のどれで拒まれる時も、DB への問い合わせは 1 回である", async () => {
    const full = await seedUser("full");
    const taken = passkeyToSave();
    await insert(full, taken);
    await insertMany(full, 9);

    expect(await queriesForSaving(full, passkeyToSave())).toEqual(["LimitReached", 1]);
    expect(await queriesForSaving(full, taken)).toEqual(["CredentialTaken", 1]);
    expect(await queriesForSaving("missing-user", passkeyToSave())).toEqual(["UserMissing", 1]);
  });
});

describe("パスキーを使った事実の記録", () => {
  test.each([
    ["小さい counter を記録しても counter は下がらない", 5, 3, 5],
    ["大きい counter を記録すると counter が進む", 5, 8, 8],
    ["counter を持たない認証器の 0 を記録する", 0, 0, 0],
  ])(
    "%s時も最後に使った日時は更新され、同じ user の別のパスキーとほかの user のパスキーは変わらない",
    async (_, stored, recorded, counter) => {
      const owner = await seedUser("owner");
      const other = await seedUser("other");
      const used = { ...passkeyToSave(), counter: stored };
      await insert(owner, used);
      await insert(owner);
      await insert(other);
      const rows = async () => [...(await listPasskeys(owner)), ...(await listPasskeys(other))];
      const isUsed = (row: { credentialId: string }) => row.credentialId === used.credentialId;
      const before = await rows();
      const id = (await findPasskeyByCredentialId(used.credentialId))?.id ?? "";
      const startedAt = Date.now();

      expect(await recordPasskeyUse(id, recorded)).toEqual({ id });

      const after = await rows();
      expect(after.find(isUsed)?.counter).toBe(counter);
      expect(after.find(isUsed)?.lastUsedAt?.getTime()).toBeGreaterThanOrEqual(startedAt);
      expect(after.find(isUsed)?.lastUsedAt?.getTime()).toBeLessThanOrEqual(Date.now());
      expect(after.filter((row) => !isUsed(row))).toEqual(before.filter((row) => !isUsed(row)));
    },
  );

  test("credential の id で引くと保存した user と値を持つ行が得られ、保存していない id と無い行への記録は何も返さない", async () => {
    const owner = await seedUser("owner");
    const { publicKey, ...passkey } = passkeyToSave();
    await insert(owner, { publicKey, ...passkey });

    const found = await findPasskeyByCredentialId(passkey.credentialId);

    expect(found).toMatchObject({ userId: owner, ...passkey });
    expect([...(found?.publicKey ?? [])]).toEqual([...publicKey]);
    expect(await findPasskeyByCredentialId("dW5zYXZlZA")).toBeUndefined();
    expect(await recordPasskeyUse(generatePasskeyId(), 8)).toBeUndefined();
  });
});
