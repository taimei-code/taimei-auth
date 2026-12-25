import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db } from "../client";
import { softDeleteCompany } from "../repositories/company";
import {
  findActiveMembershipsByUserId,
  findCurrentCompanyMembers,
  findMembersByCompanyId,
} from "../repositories/membership";
import { reassignLastUsedCompanyAfterLeaving } from "../repositories/user";
import { membership } from "../schema";
import { readUser } from "../testing/read";
import { createSeed } from "../testing/seed";

const P = "memread-test-";
const seed = createSeed(P);
const at = (month: number) => new Date(Date.UTC(2026, month - 1, 1));

describe("所属の読み出しは ACTIVE な事業所だけを、参加の古い順に返す", () => {
  beforeEach(seed.cleanup);
  afterAll(seed.cleanup);

  test("本人の所属の一覧は、削除済みの事業所を除き、参加の古い順になる", async () => {
    const user = await seed.seedUser("active");
    const newer = await seed.seedCompany("newer");
    const deleted = await seed.seedCompany("deleted");
    const older = await seed.seedCompany("older");
    await seed.seedMembership(user.id, newer, "MEMBER", at(3));
    await seed.seedMembership(user.id, deleted, "MEMBER", at(2));
    await seed.seedMembership(user.id, older, "MEMBER", at(1));
    await softDeleteCompany(deleted);

    const rows = await findActiveMembershipsByUserId(user.id);

    expect(rows.map((row) => row.companyId)).toEqual([older, newer]);
  });

  test("事業所のメンバーの一覧は参加の古い順で、時刻が同じなら membership の id の順になる", async () => {
    const companyId = await seed.seedCompany("members");
    const last = await seed.seedUser("last");
    const late = await seed.seedUser("tie-late");
    const early = await seed.seedUser("tie-early");
    await seed.seedMembership(last.id, companyId, "MEMBER", at(2));
    await db.insert(membership).values([
      { id: `${P}mbr-2`, userId: late.id, companyId, role: "MEMBER", joinedAt: at(1) },
      { id: `${P}mbr-1`, userId: early.id, companyId, role: "MEMBER", joinedAt: at(1) },
    ]);

    const members = await findMembersByCompanyId(companyId);

    expect(members.map((member) => member.userId)).toEqual([early.id, late.id, last.id]);
  });

  test("現在の事業所の読み出しは、本人が所属する ACTIVE な事業所の全員だけを返す", async () => {
    const joined = await seed.seedCompany("current");
    const outside = await seed.seedCompany("current-outsider");
    const deleted = await seed.seedCompany("current-deleted");
    const caller = await seed.seedUser("current-caller");
    const other = await seed.seedUser("current-other");
    await seed.seedMembership(caller.id, joined, "ADMIN", at(2));
    await seed.seedMembership(other.id, joined, "OWNER", at(1));
    await seed.seedMembership(other.id, outside);
    await seed.seedMembership(caller.id, deleted);
    await softDeleteCompany(deleted);

    const read = async (companyId: string) =>
      (await findCurrentCompanyMembers(caller.id, companyId)).map((m) => [m.userId, m.role]);

    expect(await read(joined)).toEqual([
      [other.id, "OWNER"],
      [caller.id, "ADMIN"],
    ]);
    expect([await read(outside), await read(deleted)]).toEqual([[], []]);
  });

  test("現在の事業所の選び直しは削除済みの事業所を選ばず、残る所属が無ければ NULL にする", async () => {
    const left = await seed.seedCompany("reassign-left");
    const deleted = await seed.seedCompany("reassign-deleted");
    const active = await seed.seedCompany("reassign-active");
    const moving = await seed.seedUser("moving", { lastUsedCompanyId: left });
    const stranded = await seed.seedUser("stranded", { lastUsedCompanyId: left });
    await seed.seedMembership(moving.id, deleted, "MEMBER", at(1));
    await seed.seedMembership(moving.id, active, "MEMBER", at(2));
    await softDeleteCompany(deleted);

    await db.transaction((tx) =>
      reassignLastUsedCompanyAfterLeaving(left, [moving.id, stranded.id], tx),
    );

    expect((await readUser(moving.id))?.lastUsedCompanyId).toBe(active);
    expect((await readUser(stranded.id))?.lastUsedCompanyId).toBeNull();
  });
});
