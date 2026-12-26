import { expect } from "bun:test";
import { Deferred, Effect, Exit } from "effect";
import type { Role } from "@/db/repositories/membership";
import { dbSuite, world } from "../../__tests__/scenario";
import { ownerIdsOf } from "../../__tests__/test-db";
import { updateCompanyInfo } from "../../company/update";
import { changeRole } from "../change-role";
import { switchCurrentCompany } from "../current-company";
import { removeMember } from "../remove";
import { transferOwnership } from "../transfer-ownership";
import { auditHeldOn } from "./test-layers";
import {
  memberForTest,
  removalGrantForTest,
  roleChangeGrantForTest,
  transferGrantForTest,
} from "./verified-for-test";
import {
  holdUntilReleased,
  meetOrBlock,
  membershipRepoWith,
  reachedOrBlocked,
  signalThenWait,
  untilBlocked,
  userRepoWith,
  waitBefore,
} from "../../__tests__/test-layers";

const { it } = dbSuite("race-test-");

const removal = (actorUserId: string, targetUserId: string, companyId: string, targetRole: Role) =>
  removeMember(removalGrantForTest({ actorUserId, targetUserId, companyId, targetRole }));

it("OWNER 2 人の同時の離脱は片方だけが成功し、もう片方は LastOwner で、OWNER が 1 人残る", function* () {
  const w = yield* world("race");
  const second = yield* w.join("second", "OWNER");
  const meet = yield* meetOrBlock(2);
  const deletingTogether = membershipRepoWith((live) => ({
    deleteMembership: (...args) => meet(live.deleteMembership(...args)),
  }));

  const results = yield* Effect.forEach(
    [w.owner, second],
    ({ id }) => Effect.exit(removal(id, id, w.co, "OWNER")),
    { concurrency: "unbounded" },
  ).pipe(Effect.provide(deletingTogether));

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
      live.reassignLastUsedCompanyAfterLeaving(...args).pipe(signalThenWait(reassigned, until)),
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

it("委譲を待っていた昇格と離脱の間に、委譲先の OWNER が抜けても、OWNER が 1 人残る", function* () {
  const w = yield* world("four");
  const rising = yield* w.join("rising", "MEMBER");
  const successor = yield* w.join("successor", "MEMBER");
  const event = Deferred.make<void>();
  const [transferred, bothWaiting, promoted, successorRemoved, risingRemoved, successorLeft] =
    yield* Effect.all([event, event, event, event, event, event]);
  const leaves = (id: string, role: Role) => removal(id, id, w.co, role);

  const transferring = transferOwnership(
    transferGrantForTest({ actorUserId: w.owner.id, toUserId: successor.id, companyId: w.co }),
  ).pipe(
    Effect.provide(
      auditHeldOn("ownership_transferred", holdUntilReleased(transferred, bothWaiting)),
    ),
  );
  const promoting = Deferred.await(transferred).pipe(
    Effect.andThen(
      changeRole(
        roleChangeGrantForTest({
          actorUserId: successor.id,
          targetUserId: rising.id,
          companyId: w.co,
          beforeRole: "MEMBER",
          nextRole: "OWNER",
        }),
      ),
    ),
    Effect.provide(
      auditHeldOn("role_changed", (step) =>
        step.pipe(
          Effect.tap(() => Deferred.succeed(promoted, undefined)),
          Effect.tap(() => reachedOrBlocked(successorRemoved, 2)),
        ),
      ),
    ),
    Effect.ensuring(Deferred.succeed(promoted, undefined)),
  );
  const risingLeaving = Deferred.await(transferred).pipe(
    Effect.andThen(untilBlocked(1)),
    Effect.andThen(leaves(rising.id, "MEMBER")),
    Effect.provide(auditHeldOn("membership_removed", signalThenWait(risingRemoved, successorLeft))),
  );
  const successorLeaving = Deferred.await(promoted).pipe(
    Effect.andThen(leaves(successor.id, "OWNER")),
    Effect.provide(
      membershipRepoWith((live) => ({
        countOwnerMemberships: (...args) =>
          live.countOwnerMemberships(...args).pipe(waitBefore(successorRemoved, risingRemoved)),
      })),
    ),
    Effect.ensuring(Deferred.succeed(successorLeft, undefined)),
  );
  const startBothWaits = Deferred.await(transferred).pipe(
    Effect.andThen(untilBlocked(2)),
    Effect.andThen(Deferred.succeed(bothWaiting, undefined)),
  );
  const [, promotion] = yield* Effect.all(
    [
      Effect.exit(transferring),
      Effect.exit(promoting),
      Effect.exit(risingLeaving),
      Effect.exit(successorLeaving),
      startBothWaits,
    ],
    { concurrency: "unbounded" },
  );

  expect(Exit.isSuccess(promotion)).toBe(true);
  expect(yield* ownerIdsOf(w.co)).toHaveLength(1);
});

it("事業所の情報の変更が commit する前でも、その事業所への切り替えは待たずに終わる", function* () {
  const w = yield* world("no-wait");
  const updated = yield* Deferred.make<void>();
  const switched = yield* Deferred.make<void>();

  const updating = updateCompanyInfo(memberForTest(w.owner.id, w.co, "OWNER"), {
    name: "renamed",
    orgCode: "CORPORATE",
  }).pipe(Effect.provide(auditHeldOn("company_updated", signalThenWait(updated, switched))));
  const switching = Deferred.await(updated).pipe(
    Effect.andThen(switchCurrentCompany({ userId: w.owner.id, companyId: w.co })),
    Effect.andThen(w.db.readCompany(w.co)),
    Effect.ensuring(Deferred.succeed(switched, undefined)),
  );
  const [, companyAtSwitch] = yield* Effect.all([updating, switching], {
    concurrency: "unbounded",
  });

  expect(companyAtSwitch?.name).not.toBe("renamed");
});
