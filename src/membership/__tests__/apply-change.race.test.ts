import { expect } from "bun:test";
import { Deferred, Effect, Exit } from "effect";
import type { Role } from "@/db/repositories/membership";
import { dbSuite, world } from "../../__tests__/scenario";
import { switchCurrentCompany } from "../current-company";
import { removeMember } from "../remove";
import { removalGrantForTest } from "./verified-for-test";
import { membershipRepoWith, userRepoWith } from "../../__tests__/test-layers";

const { it } = dbSuite("race-test-");

const removal = (actorUserId: string, targetUserId: string, companyId: string, targetRole: Role) =>
  removeMember(removalGrantForTest({ actorUserId, targetUserId, companyId, targetRole }));

const slowDelete = membershipRepoWith((live) => ({
  deleteMembership: (...args) =>
    Effect.sleep("100 millis").pipe(Effect.andThen(live.deleteMembership(...args))),
}));

it.each([
  [1],
  [2],
  [3],
  [4],
  [5],
])("%i 回目: OWNER 2 人の同時の離脱は片方だけが成功し、もう片方は LastOwner で、OWNER が 1 人残る", function* ([
  round,
]) {
  const w = yield* world(`race-${round}`);
  const second = yield* w.join("second", "OWNER");

  const results = yield* Effect.forEach(
    [w.owner, second],
    ({ id }) => Effect.exit(removal(id, id, w.co, "OWNER")),
    { concurrency: "unbounded" },
  ).pipe(Effect.provide(slowDelete));

  const failed = results.filter(Exit.isFailure);
  expect(failed).toHaveLength(1);
  expect((yield* Effect.flip(failed[0] ?? Exit.void))._tag).toBe("LastOwner");
  const remaining = yield* w.db.readMembershipsOfCompany(w.co);
  expect(remaining.map((row) => row.role)).toEqual(["OWNER"]);
});

const holdTxOpenAfterReassign = (
  reassigned: Deferred.Deferred<void>,
  until: Deferred.Deferred<void>,
) =>
  userRepoWith((live) => ({
    reassignLastUsedCompanyAfterLeaving: (...args) =>
      live.reassignLastUsedCompanyAfterLeaving(...args).pipe(
        Effect.tap(() => Deferred.succeed(reassigned, undefined)),
        Effect.tap(() => Deferred.await(until).pipe(Effect.timeoutOption("500 millis"))),
      ),
  }));

it("除名の commit 前に始めた、除名する事業所への切り替えは Forbidden で、その事業所は現在に残らない", function* () {
  const w = yield* world("sw");
  const other = yield* w.db.seedCompany("sw-other");
  const member = yield* w.join("member", "MEMBER");
  yield* w.db.seedMembership(member.id, other, "MEMBER");
  yield* w.db.setLastUsedCompany(member.id, other);
  const reassigned = yield* Deferred.make<void>();
  const switchFinished = yield* Deferred.make<void>();

  const removing = removal(w.owner.id, member.id, w.co, "MEMBER").pipe(
    Effect.provide(holdTxOpenAfterReassign(reassigned, switchFinished)),
  );
  const switching = Deferred.await(reassigned).pipe(
    Effect.andThen(switchCurrentCompany({ userId: member.id, companyId: w.co })),
    Effect.exit,
    Effect.tap(() => Deferred.succeed(switchFinished, undefined)),
  );
  const [removed, switched] = yield* Effect.all([removing, switching], {
    concurrency: "unbounded",
  });

  expect(removed).toEqual({ accountDeleted: false });
  expect((yield* Effect.flip(switched))._tag).toBe("Forbidden");
  expect((yield* w.db.readUser(member.id))?.lastUsedCompanyId).toBe(other);
});

it("先の除名の commit 前に別の事業所の除名が現在を付け替えても、除名した事業所は現在に残らない", function* () {
  const w = yield* world("both");
  const second = yield* w.db.seedCompany("both-second");
  const remaining = yield* w.db.seedCompany("both-remaining");
  const secondOwner = yield* w.db.seedUser("both-second-owner");
  yield* w.db.seedMembership(secondOwner.id, second, "OWNER");
  const member = yield* w.join("member", "MEMBER");
  for (const co of [second, remaining]) yield* w.db.seedMembership(member.id, co, "MEMBER");
  yield* w.db.setLastUsedCompany(member.id, w.co);
  const secondReassigned = yield* Deferred.make<void>();
  const firstFinished = yield* Deferred.make<void>();

  const removedFromSecond = removal(secondOwner.id, member.id, second, "MEMBER").pipe(
    Effect.provide(holdTxOpenAfterReassign(secondReassigned, firstFinished)),
  );
  const removedFromFirst = Deferred.await(secondReassigned).pipe(
    Effect.andThen(removal(w.owner.id, member.id, w.co, "MEMBER")),
    Effect.tap(() => Deferred.succeed(firstFinished, undefined)),
  );
  const results = yield* Effect.all([removedFromSecond, removedFromFirst], {
    concurrency: "unbounded",
  });

  expect(results).toEqual([{ accountDeleted: false }, { accountDeleted: false }]);
  expect((yield* w.db.readUser(member.id))?.lastUsedCompanyId).toBe(remaining);
});
