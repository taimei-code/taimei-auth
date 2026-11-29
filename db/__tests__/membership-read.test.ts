import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db } from "../client";
import { softDeleteCompany } from "../repositories/company";
import {
  countActiveMembershipsByUserId,
  findActiveMembershipsByUserId,
  findCompaniesBlockingUserDeletion,
  findCurrentCompanyMembers,
  findCurrentCompanyOfUser,
  findMembersByCompanyId,
} from "../repositories/membership";
import {
  findAbandonedSignupUserIds,
  reassignLastUsedCompanyAfterLeaving,
} from "../repositories/user";
import { membership } from "../schema";
import { readUser } from "../testing/read";
import { createSeed } from "../testing/seed";

const P = "memread-test-";
const seed = createSeed(P);
const at = (iso: string) => new Date(iso);

describe("所属の読み出しは ACTIVE な事業所だけを、参加の古い順に返す", () => {
  beforeEach(seed.cleanup);
  afterAll(seed.cleanup);

  test("findActiveMembershipsByUserId は DELETED の事業所の所属を返さず、ACTIVE な所属を参加の古い順に返す", async () => {
    const user = await seed.seedUser("active");
    const newer = await seed.seedCompany("newer");
    const deleted = await seed.seedCompany("deleted");
    const older = await seed.seedCompany("older");
    await seed.seedMembership(user.id, newer, "MEMBER", at("2026-03-01T00:00:00Z"));
    await seed.seedMembership(user.id, deleted, "MEMBER", at("2026-02-01T00:00:00Z"));
    await seed.seedMembership(user.id, older, "MEMBER", at("2026-01-01T00:00:00Z"));
    await softDeleteCompany(deleted);

    const rows = await findActiveMembershipsByUserId(user.id);

    expect(rows.map((row) => row.companyId)).toEqual([older, newer]);
  });

  test("削除済みの事業所への所属は、所属の数に数えない", async () => {
    const user = await seed.seedUser("count");
    const active = await seed.seedCompany("count-active");
    const deleted = await seed.seedCompany("count-deleted");
    await seed.seedMembership(user.id, active);
    await seed.seedMembership(user.id, deleted);
    await softDeleteCompany(deleted);

    expect(await countActiveMembershipsByUserId(user.id)).toBe(1);
  });

  test("削除済みの事業所の唯一の OWNER であることは、ユーザー削除の妨げにならない", async () => {
    const user = await seed.seedUser("blocking");
    const active = await seed.seedCompany("blocking-active");
    const deleted = await seed.seedCompany("blocking-deleted");
    await seed.seedMembership(user.id, active, "OWNER");
    await seed.seedMembership(user.id, deleted, "OWNER");
    await softDeleteCompany(deleted);

    const blocking = await db.transaction((tx) => findCompaniesBlockingUserDeletion(user.id, tx));

    expect(blocking).toEqual([{ companyId: active }]);
  });

  test("削除済みの事業所にしか所属しない user は、サインアップ放棄の候補になり、使える事業所に所属する user はならない", async () => {
    const stranded = await seed.seedUser("abandoned-stranded");
    const member = await seed.seedUser("abandoned-member");
    const deleted = await seed.seedCompany("abandoned-deleted");
    const active = await seed.seedCompany("abandoned-active");
    await seed.seedMembership(stranded.id, deleted);
    await seed.seedMembership(member.id, active);
    await softDeleteCompany(deleted);

    const candidates = await findAbandonedSignupUserIds(new Date(Date.now() + 3_600_000));

    expect(candidates.filter((id) => id.startsWith(P)).sort()).toEqual([stranded.id]);
  });

  test("現在の事業所の選び直しは、削除済みの事業所への所属を選ばない", async () => {
    const left = await seed.seedCompany("reassign-left");
    const deleted = await seed.seedCompany("reassign-deleted");
    const active = await seed.seedCompany("reassign-active");
    const user = await seed.seedUser("reassign", { lastUsedCompanyId: left });
    await seed.seedMembership(user.id, deleted, "MEMBER", at("2026-01-01T00:00:00Z"));
    await seed.seedMembership(user.id, active, "MEMBER", at("2026-02-01T00:00:00Z"));
    await softDeleteCompany(deleted);

    await db.transaction((tx) => reassignLastUsedCompanyAfterLeaving(left, [user.id], tx));

    expect((await readUser(user.id))?.lastUsedCompanyId).toBe(active);
  });

  test("findMembersByCompanyId は登録の順ではなく参加の古い順にメンバーを返す", async () => {
    const companyId = await seed.seedCompany("members");
    const third = await seed.seedUser("third");
    const second = await seed.seedUser("second");
    const first = await seed.seedUser("first");
    await seed.seedMembership(third.id, companyId, "MEMBER", at("2026-03-01T00:00:00Z"));
    await seed.seedMembership(second.id, companyId, "MEMBER", at("2026-02-01T00:00:00Z"));
    await seed.seedMembership(first.id, companyId, "MEMBER", at("2026-01-01T00:00:00Z"));

    const members = await findMembersByCompanyId(companyId);

    expect(members.map((member) => member.userId)).toEqual([first.id, second.id, third.id]);
  });

  test("findMembersByCompanyId は参加の時刻が同じメンバーを membership の id の順に返す", async () => {
    const companyId = await seed.seedCompany("tie");
    const late = await seed.seedUser("tie-late");
    const early = await seed.seedUser("tie-early");
    const joinedAt = at("2026-01-01T00:00:00Z");
    await db.insert(membership).values([
      { id: `${P}mbr-2`, userId: late.id, companyId, role: "MEMBER", joinedAt },
      { id: `${P}mbr-1`, userId: early.id, companyId, role: "MEMBER", joinedAt },
    ]);

    const members = await findMembersByCompanyId(companyId);

    expect(members.map((member) => member.userId)).toEqual([early.id, late.id]);
  });

  test("findCurrentCompanyMembers は本人が所属する ACTIVE な事業所の全員を参加の古い順に返し、findCurrentCompanyOfUser は本人の role を返す", async () => {
    const companyId = await seed.seedCompany("current");
    const caller = await seed.seedUser("current-caller");
    const other = await seed.seedUser("current-other");
    await seed.seedMembership(caller.id, companyId, "ADMIN", at("2026-02-01T00:00:00Z"));
    await seed.seedMembership(other.id, companyId, "OWNER", at("2026-01-01T00:00:00Z"));

    const members = await findCurrentCompanyMembers(caller.id, companyId);

    expect(members.map((member) => [member.userId, member.role])).toEqual([
      [other.id, "OWNER"],
      [caller.id, "ADMIN"],
    ]);
    expect(await findCurrentCompanyOfUser(caller.id, companyId)).toEqual({
      companyId,
      role: "ADMIN",
    });
  });

  test("現在の事業所の読み出しは、本人が所属しない事業所と DELETED な事業所では何も返さない", async () => {
    const outsiderCompany = await seed.seedCompany("current-outsider");
    const deletedCompany = await seed.seedCompany("current-deleted");
    const caller = await seed.seedUser("current-none");
    const other = await seed.seedUser("current-none-other");
    await seed.seedMembership(other.id, outsiderCompany);
    await seed.seedMembership(caller.id, deletedCompany);
    await seed.seedMembership(other.id, deletedCompany);
    await softDeleteCompany(deletedCompany);

    for (const companyId of [outsiderCompany, deletedCompany]) {
      expect(await findCurrentCompanyMembers(caller.id, companyId)).toEqual([]);
      expect(await findCurrentCompanyOfUser(caller.id, companyId)).toBeUndefined();
    }
  });
});
