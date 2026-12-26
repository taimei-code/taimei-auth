import { expect } from "bun:test";
import { Deferred, Effect, Exit, Ref } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { dbSuite, world } from "../../__tests__/scenario";
import { createSessionFor, sessionUserIdOf } from "../../__tests__/session-helpers";
import {
  failingSessionDeletion,
  holdUntilReleased,
  membershipRepoWith,
  signalThenWait,
  userRepoWith,
  waitBefore,
} from "../../__tests__/test-layers";
import { ownerIdsOf, TestDb } from "../../__tests__/test-db";
import { addCompany } from "../../company/create";
import { acceptInvitation } from "../../invitation/accept";
import { auditHeldOn } from "../../membership/__tests__/test-layers";
import {
  acceptGrantForTest,
  removalGrantForTest,
  transferGrantForTest,
} from "../../membership/__tests__/verified-for-test";
import { removeMember } from "../../membership/remove";
import { transferOwnership } from "../../membership/transfer-ownership";
import { deleteAccountUnlessLastOwner } from "../delete-account";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("delacc-test-");
const { exceptions: sentry } = recordSentry();

it("所属の無い user の退会は、account と session を消し、account_delete を空の payload で記帳する", function* () {
  const db = yield* TestDb;
  const user = yield* db.seedUser("alone");
  const { headers } = yield* createSessionFor(user.id);
  expect(yield* sessionUserIdOf(headers)).toBe(user.id);

  yield* deleteAccountUnlessLastOwner(user.id);

  expect(yield* db.readUser(user.id)).toBeUndefined();
  expect(yield* sessionUserIdOf(headers)).toBeUndefined();
  expect(yield* db.readSessions(user.id)).toEqual([]);
  expect(yield* auditPayloadsOf(user.id, "account_delete")).toEqual([{}]);
});

it("使える事業所の唯一の OWNER の退会は LastOwner で、user も所属も audit も変えない", function* () {
  const w = yield* world("sole");
  const before = yield* w.db.readMemberships(w.owner.id);

  const failure = yield* Effect.flip(deleteAccountUnlessLastOwner(w.owner.id));

  expect(failure._tag).toBe("LastOwner");
  expect(yield* w.db.readUser(w.owner.id)).toBeDefined();
  expect(yield* w.db.readMemberships(w.owner.id)).toEqual(before);
  expect(yield* auditPayloadsOf(w.owner.id, "account_delete")).toEqual([]);
});

it.each([
  ["OWNER が 2 人いる事業所の OWNER", "OWNER"],
  ["別の人が唯一の OWNER である事業所の ADMIN", "ADMIN"],
] as const)("%sは退会でき、残る OWNER は変わらない", function* ([, role]) {
  const w = yield* world(role);
  const leaving = yield* w.join("leaving", role);

  yield* deleteAccountUnlessLastOwner(leaving.id);

  expect(yield* w.db.readUser(leaving.id)).toBeUndefined();
  expect(yield* ownerIdsOf(w.co)).toEqual([w.owner.id]);
});

it("削除済みの事業所の唯一の OWNER は退会できる", function* () {
  const w = yield* world("deleted-co");
  yield* w.db.markCompanyDeleted(w.co);

  yield* deleteAccountUnlessLastOwner(w.owner.id);

  expect(yield* w.db.readUser(w.owner.id)).toBeUndefined();
});

it("存在しない user の退会は NotFound で、記帳しない", function* () {
  const db = yield* TestDb;
  const absent = db.ids.userId("absent");

  const failure = yield* Effect.flip(deleteAccountUnlessLastOwner(absent));

  expect(failure._tag).toBe("NotFound");
  expect(yield* auditPayloadsOf(absent, "account_delete")).toEqual([]);
});

const slowUserDelete = userRepoWith((live) => ({
  deleteUser: (...args) =>
    Effect.sleep("100 millis").pipe(Effect.andThen(live.deleteUser(...args))),
}));

it.each([
  [1],
  [2],
  [3],
  [4],
  [5],
])("%i 回目: 共同 OWNER 2 人の同時の退会は片方だけが成功し、もう片方は LastOwner で、OWNER が 1 人残る", function* ([
  round,
]) {
  const w = yield* world(`race-${round}`);
  const second = yield* w.join("second", "OWNER");

  const results = yield* Effect.forEach(
    [w.owner, second],
    ({ id }) => Effect.exit(deleteAccountUnlessLastOwner(id)),
    { concurrency: "unbounded" },
  ).pipe(Effect.provide(slowUserDelete));

  const failed = results.filter(Exit.isFailure);
  expect(failed).toHaveLength(1);
  expect((yield* Effect.flip(failed[0] ?? Exit.void))._tag).toBe("LastOwner");
  expect(yield* ownerIdsOf(w.co)).toHaveLength(1);
});

const deletionDuring = Effect.fnUntraced(function* <A, E, R>(
  userId: string,
  eventType: "ownership_transferred" | "company_created",
  write: Effect.Effect<A, E, R>,
) {
  const written = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const lockRequested = yield* Deferred.make<void>();
  const signalLockRequest = membershipRepoWith((live) => ({
    lockMembershipChangesOfUser: (...args) =>
      Deferred.succeed(lockRequested, undefined).pipe(
        Effect.andThen(live.lockMembershipChangesOfUser(...args)),
      ),
  }));
  const writing = write.pipe(
    Effect.provide(auditHeldOn(eventType, holdUntilReleased(written, release))),
  );
  const deletion = Deferred.await(written).pipe(
    Effect.andThen(deleteAccountUnlessLastOwner(userId)),
    Effect.provide(signalLockRequest),
    Effect.exit,
  );
  const releaseAfterDeletionStarts = Deferred.await(lockRequested).pipe(
    Effect.andThen(Effect.sleep("50 millis")),
    Effect.andThen(Deferred.succeed(release, undefined)),
  );
  const [result, deleted] = yield* Effect.all([writing, deletion, releaseAfterDeletionStarts], {
    concurrency: "unbounded",
  });
  return { result, deleted: yield* Effect.flip(deleted) };
});

it("委譲の commit 前に始めた委譲先の退会は、commit を待って LastOwner になり、委譲先が OWNER に残る", function* () {
  const w = yield* world("transfer-race");
  const to = yield* w.join("to", "ADMIN");
  const transfer = transferOwnership(
    transferGrantForTest({ actorUserId: w.owner.id, toUserId: to.id, companyId: w.co }),
  );

  const { deleted } = yield* deletionDuring(to.id, "ownership_transferred", transfer);

  expect(deleted._tag).toBe("LastOwner");
  expect(yield* ownerIdsOf(w.co)).toEqual([to.id]);
});

it("事業所の追加の commit 前に始めた本人の退会は、commit を待って LastOwner になる", function* () {
  const db = yield* TestDb;
  const user = yield* db.seedUser("add-race");
  const adding = addCompany(user.id, {
    name: db.ids.companyName("add-race"),
    orgCode: "PERSONAL",
  });

  const { result, deleted } = yield* deletionDuring(user.id, "company_created", adding);

  expect(deleted._tag).toBe("LastOwner");
  expect(yield* ownerIdsOf(result.company.id)).toEqual([user.id]);
});

it("退会の途中で本人が OWNER 招待を受諾し、もう 1 人の OWNER が抜けても、事業所に OWNER が 1 人残る", function* () {
  const w = yield* world("join-race");
  const leaving = yield* w.join("leaving", "NONE");
  yield* w.join("remaining", "MEMBER");
  const { token } = yield* w.invite({ email: leaving.email, role: "OWNER" });
  const invitation = yield* w.db.readInvitationByToken(token);
  if (!invitation) throw new Error("seed failed");
  const [aboutToSerialize, joined, ownersCounted, otherLeft] = yield* Effect.all([
    Deferred.make<void>(),
    Deferred.make<void>(),
    Deferred.make<void>(),
    Deferred.make<void>(),
  ]);
  const deletionInSteps = membershipRepoWith((live) => ({
    lockMembershipChangesOfUser: (...args) =>
      live.lockMembershipChangesOfUser(...args).pipe(waitBefore(aboutToSerialize, joined)),
    findCompaniesBlockingUserDeletion: (...args) =>
      live
        .findCompaniesBlockingUserDeletion(...args)
        .pipe(signalThenWait(ownersCounted, otherLeft)),
  }));

  yield* Effect.all(
    [
      deleteAccountUnlessLastOwner(leaving.id).pipe(Effect.provide(deletionInSteps), Effect.exit),
      Deferred.await(aboutToSerialize).pipe(
        Effect.andThen(acceptInvitation(acceptGrantForTest({ actor: leaving, invitation }))),
        Effect.exit,
        Effect.tap(() => Deferred.succeed(joined, undefined)),
      ),
      Deferred.await(ownersCounted).pipe(
        Effect.andThen(
          removeMember(
            removalGrantForTest({
              actorUserId: w.owner.id,
              targetUserId: w.owner.id,
              companyId: w.co,
              targetRole: "OWNER",
            }),
          ),
        ),
        Effect.exit,
        Effect.tap(() => Deferred.succeed(otherLeft, undefined)),
      ),
    ],
    { concurrency: "unbounded" },
  );

  expect(yield* ownerIdsOf(w.co)).toHaveLength(1);
});

it("TTL store の session 削除は commit の後に行い、失敗しても退会は成功して Sentry に記録する", function* () {
  const db = yield* TestDb;
  const user = yield* db.seedUser("ttl-after-commit");
  const failing = yield* failingSessionDeletion;
  sentry.length = 0;

  yield* deleteAccountUnlessLastOwner(user.id).pipe(Effect.provide(failing.layer));

  expect(yield* Ref.get(failing.userRowPresentAtCall)).toEqual([false]);
  expect(yield* db.readUser(user.id)).toBeUndefined();
  expect(sentry.map(([error, context]) => [error, context?.tags, context?.extra])).toEqual([
    ["ttl store down", { component: "deleteAccount", flow: "account-delete" }, { userId: user.id }],
  ]);
});
