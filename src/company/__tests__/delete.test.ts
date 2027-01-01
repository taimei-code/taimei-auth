import { expect } from "bun:test";
import { Deferred, Effect, Exit, Ref } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { createSessionFor } from "../../__tests__/session-helpers";
import {
  authApiWith,
  failingSessionDeletion,
  invitationRepoWith,
  membershipRepoWith,
  signalThenWait,
} from "../../__tests__/test-layers";
import { areSessionsStored } from "../../__tests__/test-ttl-store";
import { acceptInvitation } from "../../invitation/accept";
import { createInvitation } from "../../invitation/create";
import { auditFailingOn } from "../../membership/__tests__/test-layers";
import {
  acceptGrantForTest,
  inviteGrantForTest,
  memberForTest,
} from "../../membership/__tests__/verified-for-test";
import { deleteCompany } from "../delete";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("delco-test-");
const { exceptions: sentry } = recordSentry();

const remove = (actorUserId: string, companyId: string) =>
  deleteCompany(memberForTest(actorUserId, companyId, "OWNER"));

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const other = yield* w.db.seedCompany(`${key}-other`);
  const status = Effect.map(w.db.readCompany(w.co), (row) => row?.activationStatus);
  const sessionFor = (userId: string) =>
    Effect.map(createSessionFor(userId), ({ token }) => ({ userId, token }));
  const exists = (userId: string) => Effect.map(w.db.readUser(userId), (row) => row !== undefined);
  return { ...w, other, status, sessionFor, exists };
});

it("唯一の事業所を削除すると、事業所は削除済みになり、本人の account と session も消え、記帳する", function* () {
  const s = yield* scene("sole");
  const session = yield* s.sessionFor(s.owner.id);

  expect(yield* remove(s.owner.id, s.co)).toEqual({ actorDeleted: true });

  expect([yield* s.status, yield* s.db.countMemberships(s.co)]).toEqual(["DELETED", 0]);
  expect(yield* s.exists(s.owner.id)).toBe(false);
  expect(yield* areSessionsStored([session])).toEqual([false]);
  expect(yield* auditPayloadsOf(s.owner.id, "account_delete")).toEqual([{}]);
  expect(yield* auditPayloadsOf(s.owner.id, "company_deleted")).toEqual([
    { company_id: s.co, name_at_deletion: "delco-test-co-sole", deleted_by_user_id: s.owner.id },
  ]);
});

it("事業所の削除は所属と未対応の招待を片付け、ほかに所属の無い人だけを消し、残る人の現在の事業所を付け替える", function* () {
  const s = yield* scene("clean");
  const orphan = yield* s.join("orphan", "MEMBER");
  const survivor = yield* s.join("survivor", "ADMIN");
  yield* s.db.seedMembership(s.owner.id, s.other, "OWNER");
  yield* s.db.seedMembership(survivor.id, s.other, "MEMBER");
  yield* s.db.setLastUsedCompany(survivor.id, s.co);
  const expired = yield* s.invite({
    email: "delco-test-expired@example.com",
    expiresAt: new Date(0),
  });
  const valid = yield* s.invite();
  const accepted = yield* s.invite({ email: "delco-test-done@example.com", status: "ACCEPTED" });
  const sessions = [yield* s.sessionFor(orphan.id), yield* s.sessionFor(survivor.id)];

  expect(yield* remove(s.owner.id, s.co)).toEqual({ actorDeleted: false });

  expect(yield* s.db.countMemberships(s.co)).toBe(0);
  expect(yield* s.db.countMemberships(s.other)).toBe(2);
  expect([yield* s.exists(orphan.id), yield* s.exists(survivor.id)]).toEqual([false, true]);
  expect(yield* areSessionsStored(sessions)).toEqual([false, true]);
  expect((yield* s.db.readUser(survivor.id))?.lastUsedCompanyId).toBe(s.other);
  const statuses = yield* Effect.forEach([expired, valid, accepted], ({ id }) =>
    Effect.map(s.db.readInvitation(id), (row) => row?.status),
  );
  expect(statuses).toEqual(["REVOKED", "REVOKED", "ACCEPTED"]);

  const by = { company_id: s.co, revoked_by_user_id: s.owner.id };
  const revoked = yield* auditPayloadsOf(s.owner.id, "invitation_revoked");
  expect(revoked).toHaveLength(2);
  expect<unknown>(revoked).toEqual(
    expect.arrayContaining([expired, valid].map(({ id }) => ({ invitation_id: id, ...by }))),
  );
  const removal = (userId: string, role: "OWNER" | "ADMIN" | "MEMBER") => ({
    company_id: s.co,
    removed_user_id: userId,
    removed_by_user_id: s.owner.id,
    role_at_removal: role,
    was_self: userId === s.owner.id,
  });
  const removed = yield* auditPayloadsOf(s.owner.id, "membership_removed");
  expect(removed).toHaveLength(3);
  expect<unknown>(removed).toEqual(
    expect.arrayContaining([
      removal(s.owner.id, "OWNER"),
      removal(orphan.id, "MEMBER"),
      removal(survivor.id, "ADMIN"),
    ]),
  );
});

it.each([
  ["ADMIN に降格された", "ADMIN", 2],
  ["所属を外された", "NONE", 1],
] as const)(
  "入口を通った後に%s人の削除は Forbidden で、事業所も所属も変えない",
  function* ([, role, members]) {
    const s = yield* scene(`demoted-${role.toLowerCase()}`);
    const actor = yield* s.join("actor", role);

    const failure = yield* Effect.flip(remove(actor.id, s.co));

    expect(failure._tag).toBe("Forbidden");
    expect([yield* s.status, yield* s.db.countMemberships(s.co)]).toEqual(["ACTIVE", members]);
  },
);

it("存在しない事業所の削除は、所属の無い事業所と同じ Forbidden になる", function* () {
  const s = yield* scene("absent");

  const failure = yield* Effect.flip(remove(s.owner.id, "cmp_does_not_exist"));

  expect(failure._tag).toBe("Forbidden");
});

it("削除済みの事業所の削除は成功し、所属を触らず、session も消さず、記帳しない", function* () {
  const s = yield* scene("deleted");
  yield* s.db.markCompanyDeleted(s.co);
  const calls = yield* Ref.make(0);
  const counting = authApiWith((live) => ({
    deleteUserSessions: (userId) =>
      Ref.update(calls, (n) => n + 1).pipe(Effect.andThen(live.deleteUserSessions(userId))),
  }));

  expect(yield* remove(s.owner.id, s.co).pipe(Effect.provide(counting))).toEqual({
    actorDeleted: false,
  });

  expect([yield* s.db.countMemberships(s.co), yield* Ref.get(calls)]).toEqual([1, 0]);
  expect(yield* auditPayloadsOf(s.owner.id, "company_deleted")).toEqual([]);
});

it("同じ事業所の並行の削除はどちらも成功し、company_deleted は 1 行だけになる", function* () {
  const s = yield* scene("twice");
  yield* s.db.seedMembership(s.owner.id, s.other, "OWNER");

  const results = yield* Effect.all(
    [Effect.exit(remove(s.owner.id, s.co)), Effect.exit(remove(s.owner.id, s.co))],
    { concurrency: "unbounded" },
  );

  expect(results.every(Exit.isSuccess)).toBe(true);
  expect(yield* auditPayloadsOf(s.owner.id, "company_deleted")).toHaveLength(1);
  expect(yield* s.db.countMemberships(s.co)).toBe(0);
});

it("TTL store の session 削除に失敗しても削除は成功し、user の行が消えた後に呼び、Sentry に 2 件記録する", function* () {
  const s = yield* scene("ttl-failing");
  const member = yield* s.join("member", "MEMBER");
  const failing = yield* failingSessionDeletion;
  sentry.length = 0;

  yield* remove(s.owner.id, s.co).pipe(Effect.provide(failing.layer));

  expect([yield* s.status, yield* s.exists(s.owner.id), yield* s.exists(member.id)]).toEqual([
    "DELETED",
    false,
    false,
  ]);
  expect(yield* Ref.get(failing.userRowPresentAtCall)).toEqual([false, false]);
  expect(sentry.map(([error, context]) => [error, context?.tags, context?.extra])).toEqual(
    [s.owner.id, member.id]
      .sort()
      .map((userId) => [
        "ttl store down",
        { component: "deleteAccount", flow: "company-delete" },
        { userId },
      ]),
  );
});

it("account を消した後で company_deleted の記帳に失敗すると、全体が戻り、user と session と所属と未対応の招待が残る", function* () {
  const s = yield* scene("rollback");
  const member = yield* s.join("member", "MEMBER");
  const pending = yield* s.invite();
  const sessions = [yield* s.sessionFor(s.owner.id), yield* s.sessionFor(member.id)];

  yield* Effect.flip(
    remove(s.owner.id, s.co).pipe(Effect.provide(auditFailingOn("company_deleted"))),
  );

  expect([yield* s.status, yield* s.exists(s.owner.id), yield* s.exists(member.id)]).toEqual([
    "ACTIVE",
    true,
    true,
  ]);
  expect(yield* areSessionsStored(sessions)).toEqual([true, true]);
  expect(yield* s.db.countMemberships(s.co)).toBe(2);
  expect((yield* s.db.readInvitation(pending.id))?.status).toBe("PENDING");
});

it.each([[1], [2], [3], [4], [5]])(
  "%i 回目: 共通の member を持つ 2 つの事業所の同時の削除はどちらも成功し、所属の残らない 2 人が消える",
  function* ([round]) {
    const s = yield* scene(`shared-${round}`);
    const shared = [yield* s.join("a", "MEMBER"), yield* s.join("b", "MEMBER")];
    const second = yield* s.db.seedUser(`shared-${round}-second-owner`);
    yield* s.db.seedMembership(second.id, s.other, "OWNER");
    for (const { id } of shared) yield* s.db.seedMembership(id, s.other, "MEMBER");

    yield* Effect.all([remove(s.owner.id, s.co), remove(second.id, s.other)], {
      concurrency: "unbounded",
    });

    for (const { id } of shared) expect(yield* s.exists(id)).toBe(false);
  },
);

it("削除が招待を取り消してから commit するまでの招待は Forbidden で、削除済みの事業所に未対応の招待も所属も残らない", function* () {
  const s = yield* scene("invite-race");
  const inviter = yield* s.join("inviter", "ADMIN");
  yield* s.db.seedMembership(inviter.id, s.other, "OWNER");
  const email = "delete-invite-race@example.com";
  const revoked = yield* Deferred.make<void>();
  const answered = yield* Deferred.make<void>();
  const holdAfterRevoking = invitationRepoWith((live) => ({
    revokePendingInvitationsOfCompany: (...args) =>
      live.revokePendingInvitationsOfCompany(...args).pipe(signalThenWait(revoked, answered)),
  }));
  const inviting = Deferred.await(revoked).pipe(
    Effect.andThen(
      createInvitation(
        inviteGrantForTest({ actorUserId: inviter.id, companyId: s.co, email, role: "MEMBER" }),
      ),
    ),
    Effect.ensuring(Deferred.succeed(answered, undefined)),
    Effect.exit,
  );

  const [, invited] = yield* Effect.all(
    [remove(s.owner.id, s.co).pipe(Effect.provide(holdAfterRevoking)), inviting],
    { concurrency: "unbounded" },
  );

  expect((yield* Effect.flip(invited))._tag).toBe("Forbidden");
  expect(yield* s.status).toBe("DELETED");
  expect(yield* s.db.readPendingInvitation(s.co, email)).toBeUndefined();
  expect(yield* s.db.countMemberships(s.co)).toBe(0);
});

it("削除が所属を消してから commit するまでに受諾を送っても ExpiredOrUsed で、削除済みの事業所に所属は残らない", function* () {
  const s = yield* scene("accept-race");
  const invitee = yield* s.join("invitee", "NONE");
  const { token } = yield* s.invite({ email: invitee.email, role: "MEMBER" });
  const invitation = yield* s.db.readInvitationByToken(token);
  if (!invitation) throw new Error("seed failed");
  const removed = yield* Deferred.make<void>();
  const answered = yield* Deferred.make<void>();
  const holdAfterRemoving = membershipRepoWith((live) => ({
    removeMembershipsOfCompany: (...args) =>
      live.removeMembershipsOfCompany(...args).pipe(signalThenWait(removed, answered)),
  }));
  const accepting = Deferred.await(removed).pipe(
    Effect.andThen(acceptInvitation(acceptGrantForTest({ actor: invitee, invitation }))),
    Effect.ensuring(Deferred.succeed(answered, undefined)),
    Effect.exit,
  );

  const [, accepted] = yield* Effect.all(
    [remove(s.owner.id, s.co).pipe(Effect.provide(holdAfterRemoving)), accepting],
    { concurrency: "unbounded" },
  );

  expect((yield* Effect.flip(accepted))._tag).toBe("ExpiredOrUsed");
  expect(yield* s.db.countMemberships(s.co)).toBe(0);
});
