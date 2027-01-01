import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import {
  generateCompanyId,
  insertCompany,
  lockCompanyById,
  softDeleteCompany,
} from "../repositories/company";
import { generateMembershipId } from "../repositories/membership";
import { reassignLastUsedCompanyAfterLeaving } from "../repositories/user";
import { membership, user } from "../schema";
import { createSeed } from "../testing/seed";
import type { DbTx } from "../transaction";
import { inRolledBackTx } from "./rolled-back-tx";

const P = "repairlu-test-";
const seed = createSeed(P);
const REPAIR = sql.raw(
  readFileSync(
    new URL("../../drizzle/manual/0005_repair_last_used_company.sql", import.meta.url),
    "utf-8",
  ),
);
const OLDER = new Date("2026-01-01T00:00:00Z");
const NEWER = new Date("2026-02-01T00:00:00Z");

const seedUser = async (tx: DbTx, suffix: string, lastUsedCompanyId: string | null) => {
  const id = `${P}u-${suffix}`;
  const email = `${P}${suffix}@example.com`;
  await tx.insert(user).values({ id, name: suffix, email, lastUsedCompanyId });
  return id;
};

const seedCompany = async (tx: DbTx, suffix: string) => {
  const id = generateCompanyId();
  await insertCompany(tx, { id, name: `${P}co-${suffix}`, orgCode: "PERSONAL" });
  return id;
};

const join = (
  tx: DbTx,
  userId: string,
  companyId: string,
  joinedAt = OLDER,
  id = generateMembershipId(),
) => tx.insert(membership).values({ id, userId, companyId, role: "MEMBER", joinedAt });

const lastUsedOf = async (tx: DbTx, userId: string) =>
  (await tx.select().from(user).where(eq(user.id, userId)))[0]?.lastUsedCompanyId;

describe("drizzle/manual/0005_repair_last_used_company.sql", () => {
  beforeEach(seed.cleanup);
  afterAll(seed.cleanup);

  test("現在の事業所が使える所属を指さない行だけを直し、2 回目は何も直さない", () =>
    inRolledBackTx(async (tx) => {
      const active = await seedCompany(tx, "active");
      const second = await seedCompany(tx, "second");
      const left = await seedCompany(tx, "left");
      const deleted = await seedCompany(tx, "deleted");
      const locked = await lockCompanyById(tx, deleted);
      if (!locked) throw new Error("seed failed");
      await softDeleteCompany(locked);
      const removed = await seedUser(tx, "removed", left);
      const unset = await seedUser(tx, "unset", null);
      const ghost = await seedUser(tx, "ghost", deleted);
      const valid = await seedUser(tx, "valid", second);
      const alone = await seedUser(tx, "alone", null);
      await join(tx, removed, active);
      await join(tx, unset, active);
      await join(tx, ghost, deleted);
      await join(tx, valid, active);
      await join(tx, valid, second);

      const first = await tx.execute(REPAIR);

      expect(first.rowCount).toBeGreaterThanOrEqual(3);
      const after = [];
      for (const id of [removed, unset, ghost, valid, alone]) after.push(await lastUsedOf(tx, id));
      expect(after).toEqual([active, active, null, second, null]);
      expect((await tx.execute(REPAIR)).rowCount).toBe(0);
    }));

  test.each([
    ["参加の古い所属", NEWER, "1", "2"],
    ["参加の時刻が同じなら membership の id の小さい所属", OLDER, "b", "a"],
  ])(
    "使える所属が複数ある user は、修復 SQL でも除名後の選び直しでも、%sへ移る",
    (_, otherJoinedAt, otherId, expectedId) =>
      inRolledBackTx(async (tx) => {
        const scenarios = [];
        for (let n = 0; n < 12; n++) {
          const other = await seedCompany(tx, `other-${n}`);
          const expected = await seedCompany(tx, `expected-${n}`);
          const left = await seedCompany(tx, `left-${n}`);
          const repaired = await seedUser(tx, `repaired-${n}`, null);
          const reassigned = await seedUser(tx, `reassigned-${n}`, left);
          for (const [k, userId] of [repaired, reassigned].entries()) {
            const idOf = (suffix: string) => `${P}mbr-${n}-${suffix}-${k}`;
            await join(tx, userId, other, otherJoinedAt, idOf(otherId));
            await join(tx, userId, expected, OLDER, idOf(expectedId));
          }
          scenarios.push({ expected, left, repaired, reassigned });
        }

        for (const { left, reassigned } of scenarios) {
          await reassignLastUsedCompanyAfterLeaving(tx, left, [reassigned]);
        }
        await tx.execute(REPAIR);

        for (const { expected, repaired, reassigned } of scenarios) {
          expect([await lastUsedOf(tx, repaired), await lastUsedOf(tx, reassigned)]).toEqual([
            expected,
            expected,
          ]);
        }
      }),
  );
});
