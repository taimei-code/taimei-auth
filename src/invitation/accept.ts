import { Clock, Data, Effect } from "effect";
import type { UnacceptableReason } from "@/db/repositories/audit-log";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { AcceptGrant } from "../membership/guard";
import type { InviterSeen } from "@/db/repositories/membership";
import type { DbTx } from "@/db/transaction";
import { appendAuditBestEffort, appendAuditInTx } from "../audit/append";
import { generateMembershipId } from "../id-generator";
import { applyJoin } from "../membership/apply-change";
import { verifyInviter } from "../membership/policy";
import { ExpiredOrUsed } from "./errors";
import { InvitationRepo, MembershipRepo } from "../repositories";
import { Transaction } from "../transaction";

const ACCEPT_REJECTED_LOG = "invitation_accept_rejected" as const;

class Unacceptable extends Data.TaggedError("Unacceptable")<{
  readonly reason: UnacceptableReason;
}> {
  readonly inviter = null;
}

const REASON_BY_STATUS = {
  ACCEPTED: "double_accept",
  REVOKED: "revoked",
  PENDING: "expired",
} as const satisfies Record<InvitationRow["status"], UnacceptableReason>;

class InviterNotOwner extends Data.TaggedError("InviterNotOwner")<{
  readonly inviter: InviterSeen;
}> {
  readonly reason = "inviter_not_owner_or_missing" as const;
}

export const acceptInvitation = Effect.fnUntraced(function* (grant: AcceptGrant) {
  const { actor, invitation } = grant;
  const invitations = yield* InvitationRepo;
  const memberships = yield* MembershipRepo;
  const tx = yield* Transaction;
  const now = new Date(yield* Clock.currentTimeMillis);

  const apply = Effect.fnUntraced(function* (t: DbTx) {
    const accepted = yield* invitations.markInvitationAccepted(invitation.id, now, t);
    if (!accepted) {
      const seen = yield* invitations.findInvitationByToken(invitation.token, t);
      return yield* new Unacceptable({ reason: REASON_BY_STATUS[(seen ?? invitation).status] });
    }

    if (invitation.role === "OWNER") {
      const inviter =
        invitation.invitedByUserId === null
          ? undefined
          : yield* memberships.lockMembershipForShare(
              t,
              invitation.invitedByUserId,
              invitation.companyId,
            );
      const verdict = verifyInviter(inviter);
      if (verdict._tag === "Reject") return yield* new InviterNotOwner({ inviter: verdict.seen });
    }

    yield* applyJoin(t, {
      id: generateMembershipId(),
      userId: actor.id,
      companyId: invitation.companyId,
      role: invitation.role,
    });
    yield* appendAuditInTx(t, {
      eventType: "invitation_accepted",
      userId: actor.id,
      payload: {
        invitation_id: invitation.id,
        company_id: invitation.companyId,
        accepted_by_user_id: actor.id,
        role: invitation.role,
      },
    });
  });

  yield* tx
    .run(apply)
    .pipe(
      Effect.catchTag(["Unacceptable", "InviterNotOwner"], (rejected) =>
        recordRejectionAndFail(actor.id, invitation, rejected),
      ),
    );

  return { companyId: invitation.companyId };
});

const recordRejectionAndFail = Effect.fnUntraced(function* (
  actorUserId: string,
  invitation: InvitationRow,
  rejected: Unacceptable | InviterNotOwner,
) {
  const payload = {
    invitation_id: invitation.id,
    company_id: invitation.companyId,
    invited_by_user_id: invitation.invitedByUserId,
    attempted_role: invitation.role,
    inviter: rejected.inviter,
    reason: rejected.reason,
  };
  yield* Effect.sync(() =>
    console.warn(ACCEPT_REJECTED_LOG, JSON.stringify({ actor_user_id: actorUserId, ...payload })),
  );
  yield* appendAuditBestEffort({
    eventType: ACCEPT_REJECTED_LOG,
    userId: actorUserId,
    payload,
  });
  return yield* new ExpiredOrUsed();
});
