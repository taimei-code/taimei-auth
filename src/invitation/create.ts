import { Clock, Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx } from "../audit/append";
import { AuthApi } from "../auth-service";
import { runInBackground } from "../background";
import { getAppUrl } from "../email/settings";
import { generateInvitationId, generateInvitationToken } from "../id-generator";
import type { InviteGrant } from "../membership/guard";
import { captureCause } from "../sentry";
import { Transaction } from "../transaction";
import { acceptInvitationPath } from "./accept-path";
import { Forbidden } from "../failures";
import { InvitationRepo } from "../repositories";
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

const findOrInsertInvitation = Effect.fnUntraced(function* (grant: InviteGrant) {
  const { companyId, email, role } = grant;
  const actorUserId = grant.actor.id;
  const invitations = yield* InvitationRepo;
  const tx = yield* Transaction;

  const nowMillis = yield* Clock.currentTimeMillis;
  const existing = yield* invitations.findActivePendingInvitation(
    companyId,
    email,
    new Date(nowMillis),
  );
  if (existing) return { invitation: existing, reused: true };

  yield* spendInvitationAttempt(companyId);

  const inserted = yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const row = yield* invitations.insertInvitationToActiveCompany(t, {
        id: generateInvitationId(),
        companyId,
        email,
        role,
        token: generateInvitationToken(),
        expiresAt: new Date(nowMillis + INVITE_TTL_MS),
        invitedByUserId: actorUserId,
      });
      if (!row) return yield* new Forbidden();
      yield* appendAuditInTx(t, {
        eventType: "invitation_sent",
        userId: actorUserId,
        payload: {
          invitation_id: row.id,
          company_id: companyId,
          invited_email: email,
          role,
          invited_by_user_id: actorUserId,
        },
      });
      return row;
    }),
  );

  return { invitation: inserted, reused: false };
});

export const createInvitation = Effect.fnUntraced(function* (grant: InviteGrant) {
  const result = yield* findOrInsertInvitation(grant);
  yield* sendInvitationLink(grant, result.invitation.token);
  return result;
});
