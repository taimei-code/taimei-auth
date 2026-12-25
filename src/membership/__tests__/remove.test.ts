import { expect } from "bun:test";
import { Effect, Ref } from "effect";
import type { Role } from "@/db/repositories/membership";
import { dbSuite, world } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { createSessionFor } from "../../__tests__/session-helpers";
import { failingSessionDeletion } from "../../__tests__/test-layers";
import { storedSessionOf } from "../../__tests__/test-ttl-store";
import { removeMember } from "../remove";
import { auditFailingOn } from "./test-layers";
import { removalGrantForTest } from "./verified-for-test";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("rmmem-test-");
const { exceptions: sentry } = recordSentry();

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const member = yield* w.join("member", "MEMBER");
  const remove = (
    actorUserId = w.owner.id,
    targetUserId = member.id,
    targetRole: Role = "MEMBER",
  ) =>
    removeMember(removalGrantForTest({ actorUserId, targetUserId, companyId: w.co, targetRole }));
  const elsewhere = Effect.fnUntraced(function* (userId: string, role: Role, joinedAt?: Date) {
    const other = yield* w.db.seedCompany(`${key}-other-of-${userId}`);
    yield* w.db.seedMembership(userId, other, role, joinedAt);
    return other;
  });
  const lastUsedOf = (userId: string) =>
    Effect.map(w.db.readUser(userId), (row) => row?.lastUsedCompanyId);
  return { ...w, member, remove, elsewhere, lastUsedOf };
});

it.each([
  ["OWNER が、ほかに所属の無い member を外す", false, false],
  ["ほかに所属の無い member が自分で抜ける", true, false],
  ["OWNER が、ほかにも所属のある member を外す", false, true],
])("%sと、所属が消え、所属が残らない時だけ account と session も消えて、membership_removed を記帳する", function* ([
  ,
  self,
  keeps,
]) {
  const s = yield* scene(`case-${Number(self)}${Number(keeps)}`);
  if (keeps) yield* s.elsewhere(s.member.id, "MEMBER");
  const session = yield* createSessionFor(s.member.id);
  const actorUserId = self ? s.member.id : s.owner.id;

  expect(yield* s.remove(actorUserId)).toEqual({ accountDeleted: !keeps });

  expect(yield* s.roleOf(s.member)).toBeUndefined();
  expect(yield* s.db.readMemberships(s.member.id)).toHaveLength(keeps ? 1 : 0);
  expect((yield* s.db.readUser(s.member.id)) !== undefined).toBe(keeps);
  expect(yield* storedSessionOf(s.member.id, session.token)).toEqual({
    session: keeps,
    index: keeps,
  });
  expect(yield* auditPayloadsOf(actorUserId, "membership_removed")).toEqual([
    {
      company_id: s.co,
      removed_user_id: s.member.id,
      removed_by_user_id: actorUserId,
      role_at_removal: "MEMBER",
      was_self: self,
    },
  ]);
});

it("最後の OWNER を外すと LastOwner で、所属も account も現在の事業所も変わらない", function* () {
  const s = yield* scene("last");
  yield* s.db.setLastUsedCompany(s.owner.id, s.co);

  const failure = yield* Effect.flip(s.remove(s.owner.id, s.owner.id, "OWNER"));

  expect(failure._tag).toBe("LastOwner");
  expect([yield* s.roleOf(s.owner), yield* s.lastUsedOf(s.owner.id)]).toEqual(["OWNER", s.co]);
});

it.each([
  ["外した事業所を現在にしていた member は、残る所属のうち参加の古い方へ移る", "left"],
  ["別の事業所を現在にしていた member は、変わらない", "other"],
])("%s。残る OWNER の現在の事業所は変わらない", function* ([, current]) {
  const s = yield* scene(`current-${current}`);
  const older = yield* s.elsewhere(s.member.id, "MEMBER", new Date("2026-01-01"));
  const newer = yield* s.elsewhere(s.member.id, "MEMBER", new Date("2026-02-01"));
  yield* s.elsewhere(s.owner.id, "OWNER", new Date("2026-01-01"));
  yield* s.db.setLastUsedCompany(s.member.id, current === "left" ? s.co : newer);
  yield* s.db.setLastUsedCompany(s.owner.id, s.co);

  yield* s.remove();

  expect([yield* s.lastUsedOf(s.member.id), yield* s.lastUsedOf(s.owner.id)]).toEqual([
    current === "left" ? older : newer,
    s.co,
  ]);
});

it("同じ member を 2 回外すと、2 回目は NotFound で、membership_removed は 1 行だけ", function* () {
  const s = yield* scene("twice");
  yield* s.remove();

  const failure = yield* Effect.flip(s.remove());

  expect(failure._tag).toBe("NotFound");
  expect(yield* auditPayloadsOf(s.owner.id, "membership_removed")).toHaveLength(1);
});

it("membership_removed の記帳に失敗すると、除名は失敗し、所属と session は残る", function* () {
  const s = yield* scene("audit-failing");
  const session = yield* createSessionFor(s.member.id);

  yield* Effect.flip(s.remove().pipe(Effect.provide(auditFailingOn("membership_removed"))));

  expect(yield* s.roleOf(s.member)).toBe("MEMBER");
  expect(yield* storedSessionOf(s.member.id, session.token)).toEqual({
    session: true,
    index: true,
  });
});

it("TTL store の session 削除に失敗しても除名は成功し、user の行が消えた後に呼び、Sentry に記録する", function* () {
  const s = yield* scene("ttl-failing");
  const failing = yield* failingSessionDeletion;
  sentry.length = 0;

  expect(yield* s.remove().pipe(Effect.provide(failing.layer))).toEqual({ accountDeleted: true });

  expect(yield* Ref.get(failing.userRowPresentAtCall)).toEqual([false]);
  expect(sentry.map(([error, context]) => [error, context?.tags, context?.extra])).toEqual([
    [
      "ttl store down",
      { component: "deleteAccount", flow: "member-remove" },
      { userId: s.member.id },
    ],
  ]);
});
