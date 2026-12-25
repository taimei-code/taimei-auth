import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { CurrentActor } from "../account/actor-contract";
import { activate } from "../mfa/totp/activate-mfa";
import { completeLoginChallenge } from "../mfa/totp/complete-login-challenge";
import { disable } from "../mfa/totp/disable-mfa";
import { enroll } from "../mfa/totp/enroll-mfa";
import { readLoginChallengeState } from "../mfa/totp/login-challenge";
import { readOwnedMfaStatus } from "../mfa/totp/registration";
import { SpaApi } from "../spa-contract";
import { dieOnBoundary, forwardSetCookies, headersOf } from "./request-http-api";

export const MfaHandlers = HttpApiBuilder.group(SpaApi, "mfa", (handlers) =>
  handlers.handleAll({
    status: Effect.fnUntraced(function* () {
      const status = yield* readOwnedMfaStatus(yield* CurrentActor);
      return {
        enabled: status.enabled,
        recovery_codes_remaining: status.recoveryCodesRemaining,
      };
    }, dieOnBoundary),
    enroll: Effect.fnUntraced(function* () {
      const result = yield* enroll({ actor: yield* CurrentActor });
      return {
        totp_uri: result.totpUri,
        recovery_codes: result.recoveryCodes,
        enrollment_id: result.enrollmentId,
      };
    }, dieOnBoundary),
    activate: Effect.fnUntraced(function* ({ payload, request }) {
      const result = yield* activate({
        actor: yield* CurrentActor,
        headers: headersOf(request),
        code: payload.code,
        enrollmentId: payload.enrollment_id,
      });
      yield* forwardSetCookies(result.sessionChanges);
      return { ok: true as const };
    }, dieOnBoundary),
    disable: Effect.fnUntraced(function* ({ payload, request }) {
      const result = yield* disable({
        actor: yield* CurrentActor,
        headers: headersOf(request),
        code: payload.code,
        kind: payload.kind,
      });
      yield* forwardSetCookies(result.sessionChanges);
      return { ok: true as const };
    }, dieOnBoundary),
  }),
);

export const MfaChallengeHandlers = HttpApiBuilder.group(SpaApi, "mfaChallenge", (handlers) =>
  handlers.handleAll({
    state: ({ request }) => readLoginChallengeState(headersOf(request)).pipe(dieOnBoundary),
    verify: Effect.fnUntraced(function* ({ payload, request }) {
      const result = yield* completeLoginChallenge(headersOf(request), payload);
      yield* forwardSetCookies(result.forwardedHeaders);
      return { redirect_url: result.redirectUrl };
    }, dieOnBoundary),
  }),
);
