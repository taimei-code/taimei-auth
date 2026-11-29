import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { readCompany } from "../testing/read";
import { createSeed } from "../testing/seed";

const seed = createSeed("dbcompanystate-test-");

type Combination = { readonly status: "ACTIVE" | "DELETED"; readonly deleted: boolean };

const labelOf = (c: Combination) => `${c.status}/deleted_at=${c.deleted ? "set" : "null"}`;

const ALL_COMBINATIONS: readonly Combination[] = (["ACTIVE", "DELETED"] as const).flatMap(
  (status) => [false, true].map((deleted) => ({ status, deleted })),
);

const VALID_LABELS = new Set(["ACTIVE/deleted_at=null", "DELETED/deleted_at=set"]);

const VALID = ALL_COMBINATIONS.filter((c) => VALID_LABELS.has(labelOf(c)));
const INVALID = ALL_COMBINATIONS.filter((c) => !VALID_LABELS.has(labelOf(c)));

const timestampOf = (present: boolean) => (present ? sql`now()` : sql`NULL`);

const insertRaw = (c: Combination, n: number) =>
  db.execute(
    sql`INSERT INTO company (id, name, org_code, activation_status, deleted_at)
        VALUES (${`cmp_raw_state_${n}`}, ${`dbcompanystate-test-co-raw-${n}`}, 'PERSONAL', ${c.status}, ${timestampOf(c.deleted)})`,
  );

const updateRaw = (companyId: string, c: Combination) =>
  db.execute(
    sql`UPDATE company SET activation_status = ${c.status}, deleted_at = ${timestampOf(c.deleted)} WHERE id = ${companyId}`,
  );

const CHECK_VIOLATION = /new row for relation "company" violates check constraint "company_\w+"/;

const failureOf = async (run: () => PromiseLike<unknown>) =>
  run().then(
    () => undefined,
    (e: unknown) => String((e as { cause?: unknown }).cause ?? e),
  );

const countRawCompanies = async () => {
  const { rows } = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM company WHERE name LIKE 'dbcompanystate-test-co-raw-%'`,
  );
  return rows[0]?.n;
};

const stateOf = async (companyId: string) => {
  const row = await readCompany(companyId);
  return [row?.activationStatus, row?.deletedAt !== null];
};

describe("事業所の状態と削除日時の列の組", () => {
  beforeAll(seed.cleanup);
  afterAll(seed.cleanup);

  test("有効な 2 通り (使える、削除済み) の組は INSERT できる", async () => {
    for (const [n, c] of VALID.entries()) {
      expect(await failureOf(() => insertRaw(c, n))).toBeUndefined();
    }
    expect(await countRawCompanies()).toBe(2);
    await seed.cleanup();
  });

  test("無効な 2 通りの組 (使えるのに削除日時あり、削除済みなのに削除日時なし) は、どれも INSERT が check 制約の違反で失敗し、行は残らない", async () => {
    const outcomes = await Promise.all(
      INVALID.map(async (c, n) => ({
        label: labelOf(c),
        matched: CHECK_VIOLATION.test((await failureOf(() => insertRaw(c, n))) ?? ""),
      })),
    );
    expect(outcomes.filter((o) => !o.matched).map((o) => o.label)).toEqual([]);
    expect(await countRawCompanies()).toBe(0);
  });

  test("既存の使える事業所を、無効な 2 通りの組へ UPDATE すると、どれも check 制約の違反で失敗し、行は変わらない", async () => {
    const target = await seed.seedCompany("update-active");
    const outcomes: { label: string; matched: boolean }[] = [];
    for (const c of INVALID) {
      const failure = await failureOf(() => updateRaw(target, c));
      outcomes.push({ label: labelOf(c), matched: CHECK_VIOLATION.test(failure ?? "") });
    }
    expect(outcomes.filter((o) => !o.matched).map((o) => o.label)).toEqual([]);
    expect(await stateOf(target)).toEqual(["ACTIVE", false]);
  });

  test("既存の削除済みの事業所の状態だけ、または削除日時だけを戻すと、check 制約の違反で失敗し、行は変わらない", async () => {
    const target = await seed.seedCompany("update-deleted");
    await seed.markCompanyDeleted(target);
    const statusOnly = await failureOf(() =>
      db.execute(sql`UPDATE company SET activation_status = 'ACTIVE' WHERE id = ${target}`),
    );
    const deletedAtOnly = await failureOf(() =>
      db.execute(sql`UPDATE company SET deleted_at = NULL WHERE id = ${target}`),
    );
    expect([
      CHECK_VIOLATION.test(statusOnly ?? ""),
      CHECK_VIOLATION.test(deletedAtOnly ?? ""),
    ]).toEqual([true, true]);
    expect(await stateOf(target)).toEqual(["DELETED", true]);
  });

  test("既存の使える事業所は、削除済みの有効な組へ UPDATE でき、使える組へ戻せる", async () => {
    const target = await seed.seedCompany("move");
    expect(
      await failureOf(() => updateRaw(target, { status: "DELETED", deleted: true })),
    ).toBeUndefined();
    expect(await stateOf(target)).toEqual(["DELETED", true]);
    expect(
      await failureOf(() => updateRaw(target, { status: "ACTIVE", deleted: false })),
    ).toBeUndefined();
    expect(await stateOf(target)).toEqual(["ACTIVE", false]);
  });
});
