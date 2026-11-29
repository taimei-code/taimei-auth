import { Cause, Clock, Data, Effect, Match, Ref } from "effect";
import { AuthApi } from "../auth-service";
import { FALLBACK_REDIRECT } from "../sign-in-redirect";
import { MFA_CHALLENGE_SWITCH_ENV, type MfaChallengeSwitch } from "../mfa/kill-switch";
import { mfaChallengeRequired } from "../mfa/totp/challenge-required";
import { type LoginChallengeCookie, openLoginChallenge } from "../mfa/totp/login-challenge";
import { captureCause, SentryService } from "../sentry";
import type { PrimaryAuthRoute, UnmappedRoute } from "./primary-auth-routes";

export const MFA_CHALLENGE_PAGE = "/auth/mfa";
const SENTRY_TAGS = { component: "mfa-challenge" } as const;

export const KILL_SWITCH_REPORT_INTERVAL_MS = 6 * 60 * 60 * 1000;

type ChallengeInput = {
  userId: string;
  sessionToken: string;
  route: PrimaryAuthRoute;
  location: string | null | undefined;
  killSwitch: MfaChallengeSwitch;
};

export type ChallengeRefusal = "UnmappedRoute" | "IssueFailed" | "RuntimeUnavailable";

export type ChallengeDecision =
  | { readonly _tag: "Pass" }
  | { readonly _tag: "Challenge"; readonly cookie: LoginChallengeCookie }
  | { readonly _tag: "Refuse"; readonly reason: ChallengeRefusal };

const PASS: ChallengeDecision = { _tag: "Pass" };
const refuse = (reason: ChallengeRefusal): ChallengeDecision => ({ _tag: "Refuse", reason });

export const decideWhenRuntimeUnavailable = (killSwitch: MfaChallengeSwitch): ChallengeDecision =>
  Match.valueTags(killSwitch, {
    Stopped: () => PASS,
    Unreadable: () => refuse("RuntimeUnavailable"),
    Enforced: () => refuse("RuntimeUnavailable"),
  });

class UnmappedPrimaryAuthRoute extends Data.TaggedError("UnmappedPrimaryAuthRoute")<{
  readonly route: UnmappedRoute;
}> {
  override get message() {
    return `mfa-challenge: unmapped primary auth route ${this.route.path} (id=${this.route.providerId})`;
  }
}

const bestEffort = Effect.ignoreCause({ log: "Error" });

const reportFailure = (cause: Cause.Cause<unknown>) =>
  bestEffort(captureCause({ tags: SENTRY_TAGS })({ cause: Cause.squash(cause) }));

const reportPeriodically = (message: string) => {
  const reportedAt = Ref.makeUnsafe(0);
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const due = yield* Ref.modify(reportedAt, (last): readonly [boolean, number] =>
      now - last < KILL_SWITCH_REPORT_INTERVAL_MS ? [false, last] : [true, now],
    );
    if (!due) return;
    yield* bestEffort(
      SentryService.use((sentry) =>
        sentry.captureMessage(message, { level: "warning", tags: SENTRY_TAGS }),
      ),
    );
  });
};

const reportStoppedPeriodically = reportPeriodically(
  "mfa: challenge enforcement disabled by kill switch",
);
const reportUnreadablePeriodically = reportPeriodically(
  `mfa: ${MFA_CHALLENGE_SWITCH_ENV} is unreadable, so challenge enforcement stays on`,
);

const openChallenge = Effect.fnUntraced(function* (input: ChallengeInput) {
  if (input.route._tag === "Unmapped") {
    yield* reportFailure(Cause.fail(new UnmappedPrimaryAuthRoute({ route: input.route })));
    return refuse("UnmappedRoute");
  }
  return yield* openLoginChallenge({
    userId: input.userId,
    redirectUrl: input.location ?? FALLBACK_REDIRECT,
    method: input.route.method,
  }).pipe(
    Effect.map((cookie): ChallengeDecision => ({ _tag: "Challenge", cookie })),
    Effect.catchCause((cause) => reportFailure(cause).pipe(Effect.as(refuse("IssueFailed")))),
  );
});

const enforceWhenEnabled = Effect.fnUntraced(function* (input: ChallengeInput) {
  const required = yield* mfaChallengeRequired(input.userId).pipe(
    Effect.catchCause((cause) => reportFailure(cause).pipe(Effect.as(true))),
  );
  if (!required) return PASS;
  const opened = yield* openChallenge(input);
  yield* AuthApi.use((authApi) => authApi.deleteSession(input.sessionToken)).pipe(
    Effect.catchCause(reportFailure),
  );
  return opened;
});

export const enforceChallenge = (input: ChallengeInput) =>
  Match.valueTags(input.killSwitch, {
    Stopped: () => reportStoppedPeriodically.pipe(Effect.as(PASS)),
    Unreadable: () =>
      reportUnreadablePeriodically.pipe(Effect.andThen(() => enforceWhenEnabled(input))),
    Enforced: () => enforceWhenEnabled(input),
  });
