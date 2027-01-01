import { Clock, Effect } from "effect";
import type { LockedActiveCompany } from "@/db/repositories/company";
import type { Invitee } from "@/db/repositories/invitation";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx, invitationRevokedEntry } from "../audit/append";
import { AuthApi } from "../auth-service";
import { runInBackground } from "../background";
import { getAppUrl } from "../email/settings";
import { generateInvitationId, generateInvitationToken } from "../id-generator";
import { INVITATION_EXPIRES_IN_SECONDS } from "../invitation-expiry";
import type { InviteGrant } from "../membership/guard";
import { type Role, verifyInviter } from "../membership/policy";
import { captureCause } from "../sentry";
import { Transaction } from "../transaction";
import { acceptInvitationPath } from "./accept-path";
import { Forbidden } from "../failures";
import { CompanyRepo, InvitationRepo } from "../repositories";
import { spendInvitationAttempt } from "./attempt-budget";

const sendInvitationLink = Effect.fnUntraced(function* (grant: InviteGrant, token: string) {
  const authApi = yield* AuthApi;
  const callbackURL = `${getAppUrl()}${acceptInvitationPath({ invitation_token: token, target: grant.redirectTarget })}`;
  yield* runInBackground(
    authApi
      .signInMagicLink({ email: grant.email, callbackURL })
      .pipe(Effect.catch(captureCause({ tags: { handler: "accountInvitation" } }))),
  );
});

const isInviterAccepted = (invitedRole: Role, inviterRole: Role | null): boolean => {
  const check = verifyInviter(invitedRole);
  const verdict =
    check._tag === "Accept"
      ? check
      : check.judge(inviterRole === null ? undefined : { role: inviterRole });
  return verdict._tag === "Accept";
};

const resendOrInvite = Effect.fnUntraced(function* (
  locked: LockedActiveCompany,
  now: Date,
  invitee: Invitee,
  invitedByUserId: string,
) {
  const invitations = yield* InvitationRepo;
  const superseded = yield* invitations.revokePendingInvitationsOfOtherRoles(locked, invitee, now);
  const pending = yield* invitations.listPendingInvitationsToInvitee(locked, invitee, now);
  const usable = pending.find(({ invitation, inviterRole }) =>
    isInviterAccepted(invitation.role, inviterRole),
  );
  const expiresAt = new Date(now.getTime() + INVITATION_EXPIRES_IN_SECONDS * 1000);
  if (usable) {
    const { id } = usable.invitation;
    const extended = yield* invitations.extendInvitation(locked, id, expiresAt, now);
    if (extended) return { invitation: extended, reused: true, superseded };
  }
  const inserted = yield* invitations.insertInvitation(locked, {
    ...invitee,
    id: generateInvitationId(),
    token: generateInvitationToken(),
    expiresAt,
    invitedByUserId,
  });
  return { invitation: inserted, reused: false, superseded };
});

export const createInvitation = Effect.fnUntraced(function* (grant: InviteGrant) {
  const { companyId, email, role } = grant;
  const actorUserId = grant.actor.id;
  const tx = yield* Transaction;

  yield* spendInvitationAttempt(grant);
  const now = new Date(yield* Clock.currentTimeMillis);
  const result = yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const locked = yield* CompanyRepo.use((companies) =>
        companies.lockActiveCompanyById(t, companyId),
      );
      if (!locked) return yield* new Forbidden();
      const sent = yield* resendOrInvite(locked, now, { email, role }, actorUserId);
      for (const { id } of sent.superseded) {
        yield* appendAuditInTx(
          t,
          invitationRevokedEntry(actorUserId, { invitationId: id, companyId }),
        );
      }
      if (sent.reused) {
        yield* appendAuditInTx(t, {
          eventType: "invitation_resent",
          userId: actorUserId,
          payload: {
            invitation_id: sent.invitation.id,
            company_id: companyId,
            resent_by_user_id: actorUserId,
            expires_at: sent.invitation.expiresAt.toISOString(),
          },
        });
        return sent;
      }
      yield* appendAuditInTx(t, {
        eventType: "invitation_sent",
        userId: actorUserId,
        payload: {
          invitation_id: sent.invitation.id,
          company_id: companyId,
          invited_email: email,
          role,
          invited_by_user_id: actorUserId,
        },
      });
      return sent;
    }),
  );

  yield* sendInvitationLink(grant, result.invitation.token);
  return result;
});
