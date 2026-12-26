import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { CurrentActor } from "../account/actor-contract";
import { acceptInvitation } from "../invitation/accept";
import { createInvitation } from "../invitation/create";
import { pendingInvitationsOf } from "../invitation/pending-invitations";
import { revokeInvitation } from "../invitation/revoke";
import { requireInvitationAccept, requireInvite, requireMembershipOf } from "../membership/guard";
import { SpaApi } from "../spa-contract";
import { dieOnBoundary } from "./request-http-api";

export const InvitationHandlers = HttpApiBuilder.group(SpaApi, "invitation", (handlers) =>
  handlers.handleAll({
    pending: Effect.fnUntraced(function* ({ params }) {
      const member = yield* requireMembershipOf(yield* CurrentActor, params.companyId, "ADMIN");
      return { invitations: yield* pendingInvitationsOf(member) };
    }, dieOnBoundary),
    create: Effect.fnUntraced(function* ({ params, payload }) {
      const grant = yield* requireInvite({
        actor: yield* CurrentActor,
        companyId: params.companyId,
        body: payload,
      });
      return yield* createInvitation(grant);
    }, dieOnBoundary),
    revoke: Effect.fnUntraced(function* ({ params }) {
      const member = yield* requireMembershipOf(yield* CurrentActor, params.companyId, "ADMIN");
      yield* revokeInvitation(member, params.invitationId);
      return { ok: true as const };
    }, dieOnBoundary),
    accept: Effect.fnUntraced(function* ({ payload }) {
      const grant = yield* requireInvitationAccept({
        actor: yield* CurrentActor,
        token: payload.invitationToken,
      });
      if (grant.mode === "reused") {
        return { ok: true as const, companyId: grant.companyId, reused: true as const };
      }
      const { companyId } = yield* acceptInvitation(grant);
      return { ok: true as const, companyId };
    }, dieOnBoundary),
  }),
);
