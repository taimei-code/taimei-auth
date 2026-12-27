import { Clock, Effect, Match } from "effect";
import { appendAuditBestEffort } from "../../audit/append";
import { AuthApi } from "../../auth-service";
import { MfaTotpRepo } from "../../repositories";
import { getClientContext } from "../../request-context";
import { captureCause } from "../../sentry";
import { AlreadyEnabled, EnrollmentChanged, InvalidCode } from "../errors";
import { notifyMfaEnabled } from "../notification-adapter";
import { decryptValue, mfaKeyRing, secretCipher } from "./cipher";
import { resetLoginAttempts } from "./login-challenge";
import { revokeOtherSessionsOrUnauthorized } from "./revoke-other-sessions";
import { matchTotpCode } from "./totp-engine";
import type { Actor } from "../../account/actor-contract";

const revokeSessionsStartedBeforeEnabled = (headers: Headers, userId: string) =>
  revokeOtherSessionsOrUnauthorized(headers).pipe(
    Effect.catchTag("Unauthorized", () =>
      AuthApi.use((authApi) => authApi.deleteUserSessions(userId)),
    ),
    Effect.catch(captureCause({ tags: { component: "mfa-activation-second-revoke" } })),
  );

export const activate = Effect.fnUntraced(function* (input: {
  actor: Pick<Actor, "id" | "email">;
  headers: Headers;
  enrollmentId: string;
  code: string;
}) {
  const mfa = yield* MfaTotpRepo;
  const { row } = yield* Match.valueTags(yield* mfa.findMfaTotp(input.actor.id), {
    Unregistered: () => Effect.fail(new EnrollmentChanged()),
    Enabled: () => Effect.fail(new AlreadyEnabled()),
    Unverified: Effect.succeed,
  });
  if (input.enrollmentId !== row.enrollmentId) return yield* new EnrollmentChanged();

  const ring = yield* mfaKeyRing;
  const secret = yield* Effect.promise(() => decryptValue(ring, secretCipher(row), input.actor.id));
  const timestep = matchTotpCode(secret, input.code, yield* Clock.currentTimeMillis);
  if (timestep === null) return yield* new InvalidCode();

  const sessionChanges = yield* revokeOtherSessionsOrUnauthorized(input.headers);

  const wonConcurrentActivation = yield* mfa.activateMfaTotp(
    input.actor.id,
    row.enrollmentId,
    timestep,
  );
  if (!wonConcurrentActivation) {
    return yield* Match.valueTags(yield* mfa.findMfaTotp(input.actor.id), {
      Enabled: () => Effect.fail(new AlreadyEnabled()),
      Unregistered: () => Effect.fail(new EnrollmentChanged()),
      Unverified: () => Effect.fail(new EnrollmentChanged()),
    });
  }

  yield* resetLoginAttempts(input.actor.id);

  const { ip, userAgent } = getClientContext(input.headers);
  yield* appendAuditBestEffort({
    eventType: "mfa_enabled",
    userId: input.actor.id,
    payload: { ip, userAgent },
  });
  yield* notifyMfaEnabled(input.actor.email);
  yield* revokeSessionsStartedBeforeEnabled(input.headers, input.actor.id);
  return { sessionChanges };
});
