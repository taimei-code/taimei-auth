import { Clock, Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx, invitationRevokedEntry } from "../audit/append";
import { AuthApi } from "../auth-service";
import { runInBackground } from "../background";
import { getAppUrl } from "../email/settings";
import { generateInvitationId, generateInvitationToken } from "../id-generator";
import type { InviteGrant } from "../membership/guard";
import { captureCause } from "../sentry";
import { Transaction } from "../transaction";
import { acceptInvitationPath } from "./accept-path";
import { Forbidden } from "../failures";
import { isActiveCompany } from "../company/policy";
import { CompanyRepo, InvitationRepo } from "../repositories";
import { spendInvitationAttempt } from "./attempt-budget";

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

const sendInvitationLink = Effect.fnUntraced(function* (grant: InviteGrant, token: string) {
  const authApi = yield* AuthApi;
  const callbackURL = `${getAppUrl()}${acceptInvitationPath({ invitation_token: token, target: grant.redirectTarget })}`;
  yield* runInBackground(
    authApi
      .signInMagicLink({ email: grant.email, callbackURL })
      .pipe(Effect.catch(captureCause({ tags: { handler: "accountInvitation" } }))),
  );
});

export const createInvitation = Effect.fnUntraced(function* (grant: InviteGrant) {
  const { companyId, email, role } = grant;
  const actorUserId = grant.actor.id;
  const invitations = yield* InvitationRepo;
  const tx = yield* Transaction;

  yield* spendInvitationAttempt(grant);
  const nowMillis = yield* Clock.currentTimeMillis;
  const result = yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const locked = yield* CompanyRepo.use((companies) => companies.lockCompanyById(t, companyId));
      if (!locked || !isActiveCompany(locked.row)) return yield* new Forbidden();
      const found = yield* invitations.findOrInsertPendingInvitation(locked, new Date(nowMillis), {
        id: generateInvitationId(),
        email,
        role,
        token: generateInvitationToken(),
        expiresAt: new Date(nowMillis + INVITE_TTL_MS),
        invitedByUserId: actorUserId,
      });
      for (const { id } of found.superseded) {
        yield* appendAuditInTx(
          t,
          invitationRevokedEntry(actorUserId, { invitationId: id, companyId }),
        );
      }
      if (found.reused) {
        yield* appendAuditInTx(t, {
          eventType: "invitation_resent",
          userId: actorUserId,
          payload: {
            invitation_id: found.invitation.id,
            company_id: companyId,
            resent_by_user_id: actorUserId,
            expires_at: found.invitation.expiresAt.toISOString(),
          },
        });
        return found;
      }
      yield* appendAuditInTx(t, {
        eventType: "invitation_sent",
        userId: actorUserId,
        payload: {
          invitation_id: found.invitation.id,
          company_id: companyId,
          invited_email: email,
          role,
          invited_by_user_id: actorUserId,
        },
      });
      return found;
    }),
  );

  yield* sendInvitationLink(grant, result.invitation.token);
  return result;
});
