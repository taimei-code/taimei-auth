import { expect } from "bun:test";
import { Deferred, Effect, Exit, Layer, Ref } from "effect";
import { deleteAccountUnlessLastOwner } from "../account/delete-account";
import { acceptInvitation } from "../invitation/accept";
import { acceptGrantForTest, removalGrantForTest } from "../membership/__tests__/verified-for-test";
import { switchCurrentCompany } from "../membership/current-company";
import { removeMember } from "../membership/remove";
import { auditRowsFor } from "./live-runner";
import { dbSuite, world } from "./scenario";
import { recordSentry } from "./sentry-recorder";
import {
  authApiWith,
  companyRepoWith,
  invitationRepoWith,
  signalThenWait,
  untilBlocked,
  userRepoWith,
  waitBefore,
} from "./test-layers";

const { it } = dbSuite("deadlock-test-");
const sentry = recordSentry();

const deadlocksReported = () =>
  sentry.warnings().filter(([, context]) => context?.tags?.component === "transaction-deadlock");

it("退会と、同じ人の事業所の切り替えが待ち合っても、退会は 1 回だけ成立し、どちらも DbError にならない", function* () {
  const w = yield* world("switch");
  const member = yield* w.join("member", "MEMBER");
  const membershipShared = yield* Deferred.make<void>();
  const deletingUser = yield* Deferred.make<void>();
  const sessionDeletions = yield* Ref.make(0);
  const deletionBlockedOnce = yield* Effect.cached(untilBlocked());
  const switching = switchCurrentCompany({ userId: member.id, companyId: w.co }).pipe(
    Effect.provide(
      userRepoWith((live) => ({
        lockCurrentCompanyOf: (...args) =>
          deletionBlockedOnce.pipe(
            Effect.andThen(live.lockCurrentCompanyOf(...args)),
            waitBefore(membershipShared, deletingUser),
          ),
      })),
    ),
  );
  const leaving = Deferred.await(membershipShared).pipe(
    Effect.andThen(deleteAccountUnlessLastOwner(member.id)),
    Effect.provide(
      Layer.merge(
        userRepoWith((live) => ({
          deleteUser: (...args) =>
            Deferred.succeed(deletingUser, undefined).pipe(
              Effect.andThen(live.deleteUser(...args)),
            ),
        })),
        authApiWith(() => ({
          deleteUserSessions: () => Ref.update(sessionDeletions, (count) => count + 1),
        })),
      ),
    ),
  );

  const [switched, left] = yield* Effect.all([Effect.exit(switching), Effect.exit(leaving)], {
    concurrency: "unbounded",
  });

  expect(deadlocksReported()).not.toHaveLength(0);
  expect(Exit.isSuccess(left)).toBe(true);
  if (Exit.isFailure(switched)) expect((yield* Effect.flip(switched))._tag).toBe("Forbidden");
  expect(yield* auditRowsFor(member.id, "account_delete")).toHaveLength(1);
  expect(yield* Ref.get(sessionDeletions)).toBe(1);
});

it("OWNER 招待の受諾と、招待した人の除名が待ち合っても、記録は 1 件ずつで、どちらも DbError にならない", function* () {
  const w = yield* world("accept");
  const inviter = yield* w.join("inviter", "OWNER");
  const invitee = yield* w.join("invitee", "NONE");
  const { token } = yield* w.invite({
    email: invitee.email,
    role: "OWNER",
    invitedByUserId: inviter.id,
  });
  const invitation = yield* w.db.readInvitationByToken(token);
  if (!invitation) throw new Error("seed failed");
  const sessionDeletions = yield* Ref.make(0);
  const invitationMarked = yield* Deferred.make<void>();
  const removing = yield* Deferred.make<void>();
  const removalBlockedOnce = yield* Effect.cached(untilBlocked());
  const accepting = acceptInvitation(acceptGrantForTest({ actor: invitee, invitation })).pipe(
    Effect.provide(
      invitationRepoWith((live) => ({
        markInvitationAccepted: (...args) =>
          live.markInvitationAccepted(...args).pipe(
            signalThenWait(invitationMarked, removing),
            Effect.tap(() => removalBlockedOnce),
          ),
      })),
    ),
  );
  const removal = Deferred.await(invitationMarked).pipe(
    Effect.andThen(
      removeMember(
        removalGrantForTest({
          actorUserId: w.owner.id,
          targetUserId: inviter.id,
          companyId: w.co,
          targetRole: "OWNER",
        }),
      ),
    ),
    Effect.provide(
      Layer.merge(
        authApiWith(() => ({
          deleteUserSessions: () => Ref.update(sessionDeletions, (count) => count + 1),
        })),
        companyRepoWith((live) => ({
          lockCompanyById: (...args) =>
            live
              .lockCompanyById(...args)
              .pipe(Effect.tap(() => Deferred.succeed(removing, undefined))),
        })),
      ),
    ),
  );

  const [accepted, removed] = yield* Effect.all([Effect.exit(accepting), Effect.exit(removal)], {
    concurrency: "unbounded",
  });

  expect(deadlocksReported()).not.toHaveLength(0);
  expect(Exit.isSuccess(removed)).toBe(true);
  if (Exit.isFailure(accepted)) expect((yield* Effect.flip(accepted))._tag).toBe("ExpiredOrUsed");
  expect(yield* auditRowsFor(w.owner.id, "membership_removed")).toHaveLength(1);
  expect(yield* auditRowsFor(inviter.id, "account_delete")).toHaveLength(1);
  expect(yield* Ref.get(sessionDeletions)).toBe(1);
  expect(yield* auditRowsFor(invitee.id, "invitation_accepted")).toHaveLength(
    Exit.isSuccess(accepted) ? 1 : 0,
  );
});
