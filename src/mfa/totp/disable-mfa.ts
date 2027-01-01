import { Effect, Match } from "effect";
import { type AuditedUserAgent, auditedUserAgent } from "@/db/audited-user-agent";
import type { Actor } from "../../account/actor-contract";
import { appendAuditBestEffort } from "../../audit/append";
import { MfaTotpRepo, UserRepo } from "../../repositories";
import { getClientContext } from "../../request-context";
import { resetDisableAttempts, spendDisableAttempt } from "../disable-attempt-budget";
import { InvalidCode } from "../errors";
import type { MfaCodeKind } from "../mfa-contract";
import { notifyMfaDisabled, notifyMfaDisabledForManagement } from "../notification-adapter";
import { requireEnabled } from "./registration";
import { revokeOtherSessionsOrUnauthorized } from "./revoke-other-sessions";
import { consumeMatchedCode, matchOwnedCode } from "./verify-code";

type AuditedClient = { readonly ip: string | null; readonly userAgent: AuditedUserAgent };

const recordDisabled = (userId: string, client: AuditedClient) =>
  appendAuditBestEffort({ eventType: "mfa_disabled", userId, payload: client });

export const disable = Effect.fnUntraced(function* (input: {
  actor: Pick<Actor, "id" | "email">;
  headers: Headers;
  code: string;
  kind: MfaCodeKind;
}) {
  const mfa = yield* MfaTotpRepo;
  yield* requireEnabled(yield* mfa.readMfaVerification(input.actor.id));

  yield* spendDisableAttempt(input.actor.id);
  const matched = yield* matchOwnedCode(input.actor.id, { code: input.code, kind: input.kind });
  const sessionChanges = yield* revokeOtherSessionsOrUnauthorized(input.headers);
  yield* consumeMatchedCode(input.actor.id, matched);
  yield* resetDisableAttempts(input.actor.id);

  const deleted = yield* mfa.deleteMfaTotpEnrollment({
    userId: input.actor.id,
    enrollmentId: matched.enrollmentId,
  });
  if (deleted === 0) return yield* new InvalidCode();
  yield* recordDisabled(input.actor.id, getClientContext(input.headers));
  yield* notifyMfaDisabled(input.actor.email);
  return { sessionChanges };
});

export type ForceDisableResult =
  | { readonly _tag: "UserNotFound" }
  | { readonly _tag: "NotRegistered" }
  | { readonly _tag: "UnverifiedCleared" }
  | { readonly _tag: "AlreadyDisabled" }
  | { readonly _tag: "Disabled"; readonly notified: boolean };

const MANAGEMENT_CLI_CLIENT = {
  ip: null,
  userAgent: auditedUserAgent("management/disable-user-mfa"),
};

const forceDisableRegistered = Effect.fnUntraced(function* (userId: string, email: string) {
  if ((yield* MfaTotpRepo.use((mfa) => mfa.deleteMfaTotp(userId))) === 0)
    return { _tag: "AlreadyDisabled" } as const satisfies ForceDisableResult;
  yield* recordDisabled(userId, MANAGEMENT_CLI_CLIENT);
  const notified = yield* notifyMfaDisabledForManagement(email);
  return { _tag: "Disabled", notified } as const satisfies ForceDisableResult;
});

export const forceDisableMfa = Effect.fnUntraced(function* (userId: string) {
  const user = yield* UserRepo.use((users) => users.findUserById(userId));
  if (!user) return { _tag: "UserNotFound" } as const satisfies ForceDisableResult;
  const mfa = yield* MfaTotpRepo;
  return yield* Match.valueTags(yield* mfa.readMfaVerification(userId), {
    Unregistered: () =>
      Effect.succeed({ _tag: "NotRegistered" } as const satisfies ForceDisableResult),
    Unverified: () =>
      mfa
        .deleteMfaTotp(userId)
        .pipe(Effect.as({ _tag: "UnverifiedCleared" } as const satisfies ForceDisableResult)),
    Enabled: () => forceDisableRegistered(userId, user.email),
  });
});
