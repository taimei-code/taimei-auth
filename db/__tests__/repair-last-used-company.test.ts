import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { like, sql } from "drizzle-orm";
import { db } from "../client";
import { generateCompanyId, insertCompany, softDeleteCompany } from "../repositories/company";
import { generateMembershipId, insertMembership } from "../repositories/membership";
import { reassignLastUsedCompanyAfterLeaving } from "../repositories/user";
import { company, membership, user } from "../schema";
import type { DbTx } from "../transaction";
import { inRolledBackTx } from "./rolled-back-tx";

const P = "repairlu-test-";
const REPAIR_SQL = readFileSync(
  new URL("../../drizzle/manual/0005_repair_last_used_company.sql", import.meta.url),
  "utf-8",
);

async function cleanup() {
  await db.delete(membership).where(like(membership.userId, `${P}%`));
  await db.delete(user).where(like(user.id, `${P}%`));
  await db.delete(company).where(like(company.name, `${P}%`));
}

async function seedUser(tx: DbTx, suffix: string, lastUsedCompanyId: string | null) {
  const id = `${P}u-${suffix}`;
  await tx.insert(user).values({
    id,
    name: `U ${suffix}`,
    email: `${P}${suffix}@example.com`,
    lastUsedCompanyId,
  });
  return id;
}

async function seedCompany(tx: DbTx, suffix: string) {
  const id = generateCompanyId();
  await insertCompany({ id, name: `${P}co-${suffix}`, orgCode: "PERSONAL" }, tx);
  return id;
}

const join = (tx: DbTx, userId: string, companyId: string) =>
  insertMembership({ id: generateMembershipId(), userId, companyId, role: "MEMBER" }, tx);

async function lastUsedOf(tx: DbTx, userId: string) {
  const rows = await tx.execute<{ last_used_company_id: string | null }>(
    sql`SELECT last_used_company_id FROM "user" WHERE id = ${userId}`,
  );
  return rows.rows[0]?.last_used_company_id;
}

describe("drizzle/manual/0005_repair_last_used_company.sql", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("current 事業所が ACTIVE の所属を指さない行だけを直し、2 回目は 0 行", () =>
    inRolledBackTx(async (tx) => {
      const active = await seedCompany(tx, "active");
      const second = await seedCompany(tx, "second");
      const left = await seedCompany(tx, "left");
      const deleted = await seedCompany(tx, "deleted");
      await softDeleteCompany(deleted, tx);

      const removed = await seedUser(tx, "removed", left);
      await join(tx, removed, active);
      const nulled = await seedUser(tx, "nulled", null);
      await join(tx, nulled, active);
      const ghost = await seedUser(tx, "ghost", deleted);
      await join(tx, ghost, deleted);
      const valid = await seedUser(tx, "valid", second);
      await join(tx, valid, active);
      await join(tx, valid, second);
      const alone = await seedUser(tx, "alone", null);

      const first = await tx.execute(sql.raw(REPAIR_SQL));

      expect(first.rowCount).toBeGreaterThanOrEqual(3);
      expect(await lastUsedOf(tx, removed)).toBe(active);
      expect(await lastUsedOf(tx, nulled)).toBe(active);
      expect(await lastUsedOf(tx, ghost)).toBeNull();
      expect(await lastUsedOf(tx, valid)).toBe(second);
      expect(await lastUsedOf(tx, alone)).toBeNull();
      expect((await tx.execute(sql.raw(REPAIR_SQL))).rowCount).toBe(0);
    }));

  const joinAt = (tx: DbTx, id: string, userId: string, companyId: string, joinedAt: Date) =>
    tx.insert(membership).values({ id, userId, companyId, role: "MEMBER", joinedAt });
  const OLDER = new Date("2026-01-01T00:00:00Z");
  const NEWER = new Date("2026-02-01T00:00:00Z");
  const SCENARIOS = Array.from({ length: 12 }, (_, n) => n);

  test("使える所属が複数ある user は、参加の古い所属に選び直される (参加の新しい所属を先に作っても)", () =>
    inRolledBackTx(async (tx) => {
      const expected: string[] = [];
      const picked: string[] = [];
      for (const n of SCENARIOS) {
        const newer = await seedCompany(tx, `order-newer-${n}`);
        const older = await seedCompany(tx, `order-older-${n}`);
        const userId = await seedUser(tx, `order-${n}`, null);
        await joinAt(tx, `${P}mbr-order-${n}-1`, userId, newer, NEWER);
        await joinAt(tx, `${P}mbr-order-${n}-2`, userId, older, OLDER);
        expected.push(older);
        picked.push(userId);
      }

      await tx.execute(sql.raw(REPAIR_SQL));

      expect(await Promise.all(picked.map((userId) => lastUsedOf(tx, userId)))).toEqual(expected);
    }));

  test("参加の時刻が同じ複数の所属は、membership の id の小さい方に選び直される", () =>
    inRolledBackTx(async (tx) => {
      const expected: string[] = [];
      const picked: string[] = [];
      for (const n of SCENARIOS) {
        const viaB = await seedCompany(tx, `tie-b-${n}`);
        const viaA = await seedCompany(tx, `tie-a-${n}`);
        const userId = await seedUser(tx, `tie-${n}`, null);
        await joinAt(tx, `${P}mbr-tie-${n}-b`, userId, viaB, OLDER);
        await joinAt(tx, `${P}mbr-tie-${n}-a`, userId, viaA, OLDER);
        expected.push(viaA);
        picked.push(userId);
      }

      await tx.execute(sql.raw(REPAIR_SQL));

      expect(await Promise.all(picked.map((userId) => lastUsedOf(tx, userId)))).toEqual(expected);
    }));

  test("同じ所属を持つ user を、修復 SQL と除名後の選び直しでそれぞれ直すと、同じ事業所に選び直される", () =>
    inRolledBackTx(async (tx) => {
      const byRepair: string[] = [];
      const byLeaving: string[] = [];
      const lefts: string[] = [];
      for (const n of SCENARIOS) {
        const newer = await seedCompany(tx, `agree-newer-${n}`);
        const older = await seedCompany(tx, `agree-older-${n}`);
        const left = await seedCompany(tx, `agree-left-${n}`);
        const repairUser = await seedUser(tx, `agree-repair-${n}`, null);
        const leavingUser = await seedUser(tx, `agree-leaving-${n}`, left);
        for (const [k, userId] of [repairUser, leavingUser].entries()) {
          await joinAt(tx, `${P}mbr-agree-${n}-newer-${k}`, userId, newer, NEWER);
          await joinAt(tx, `${P}mbr-agree-${n}-older-${k}`, userId, older, OLDER);
        }
        byRepair.push(repairUser);
        byLeaving.push(leavingUser);
        lefts.push(left);
      }

      for (const [n, left] of lefts.entries()) {
        await reassignLastUsedCompanyAfterLeaving(left, [byLeaving[n] ?? ""], tx);
      }
      await tx.execute(sql.raw(REPAIR_SQL));

      expect(await Promise.all(byRepair.map((userId) => lastUsedOf(tx, userId)))).toEqual(
        await Promise.all(byLeaving.map((userId) => lastUsedOf(tx, userId))),
      );
    }));
});
