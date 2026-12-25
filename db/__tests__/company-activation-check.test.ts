import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type SQL, sql } from "drizzle-orm";
import { db } from "../client";
import { failureOf } from "./failure-text";
import { readCompany } from "../testing/read";
import { createSeed } from "../testing/seed";

const P = "dbcompanystate-test-";
const seed = createSeed(P);
const CHECK_VIOLATION = /new row for relation "company" violates check constraint "company_\w+"/;

const rejectedByCheck = async (statement: SQL) => {
  const failure = await failureOf(() => db.execute(statement));
  if (failure !== undefined) expect(failure).toMatch(CHECK_VIOLATION);
  return failure !== undefined;
};

const stateOf = async (companyId: string) => {
  const row = await readCompany(companyId);
  return [row?.activationStatus, row?.deletedAt !== null];
};

describe("事業所の状態と削除日時の列の組", () => {
  beforeAll(seed.cleanup);
  afterAll(seed.cleanup);

  test.each([
    ["ACTIVE", false, false],
    ["ACTIVE", true, true],
    ["DELETED", false, true],
    ["DELETED", true, false],
  ])("状態 %s、削除日時あり %s の INSERT を check 制約が拒むかは %s", async (status, at, no) => {
    const id = `${P}raw-${status}-${at}`;
    const insert = sql`INSERT INTO company (id, name, org_code, activation_status, deleted_at)
      VALUES (${id}, ${id}, 'PERSONAL', ${status}, ${at ? sql`now()` : sql`NULL`})`;

    expect(await rejectedByCheck(insert)).toBe(no);
    expect((await readCompany(id)) === undefined).toBe(no);
  });

  type Status = "ACTIVE" | "DELETED";

  test.each<[Status, string, SQL, [Status, boolean]]>([
    ["ACTIVE", "削除日時だけを入れる", sql`deleted_at = now()`, ["ACTIVE", false]],
    ["ACTIVE", "状態だけを DELETED にする", sql`activation_status = 'DELETED'`, ["ACTIVE", false]],
    [
      "ACTIVE",
      "両方を削除済みにする",
      sql`activation_status = 'DELETED', deleted_at = now()`,
      ["DELETED", true],
    ],
    ["DELETED", "状態だけを ACTIVE に戻す", sql`activation_status = 'ACTIVE'`, ["DELETED", true]],
    ["DELETED", "削除日時だけを消す", sql`deleted_at = NULL`, ["DELETED", true]],
    [
      "DELETED",
      "両方を使える状態に戻す",
      sql`activation_status = 'ACTIVE', deleted_at = NULL`,
      ["ACTIVE", false],
    ],
  ])("%s の事業所で%s UPDATE は、組がそろう時だけ通る", async (from, change, set, after) => {
    const id = await seed.seedCompany(`${from}-${change}`);
    if (from === "DELETED") await seed.markCompanyDeleted(id);

    const rejected = await rejectedByCheck(sql`UPDATE company SET ${set} WHERE id = ${id}`);

    expect(rejected).toBe(after[0] === from);
    expect(await stateOf(id)).toEqual(after);
  });
});
