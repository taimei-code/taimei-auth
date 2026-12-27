import { constantTimeEqual, makeSignature } from "better-auth/crypto";
import { Effect, Option, Schema } from "effect";
import { parse as parseCookieHeader, serialize as serializeSetCookie } from "hono/utils/cookie";
import { AuthApi } from "../../auth-service";
import { generateLoginChallengeId } from "../../id-generator";
import { TtlStore } from "../../ttl-store-service";
import { captureCause, captureMessage } from "../../sentry";
import {
  ATTEMPT_BUDGETS,
  attemptBudgetKey,
  spendAttemptBudgetFailClosed,
} from "../../attempt-budget";
import { ChallengeExpired, type InvalidCode, Locked } from "../errors";
import { ownKey, type TtlKey } from "../../ttl-key";

const LOGIN_CHALLENGE_COOKIE = "__Host-mfa_login_challenge";

const ATTEMPT_BUDGET = ATTEMPT_BUDGETS.mfaLoginChallenge;
const USER_ATTEMPT_BUDGET = ATTEMPT_BUDGETS.mfaLoginPerUser;
const CHALLENGE_TTL_SECONDS = ATTEMPT_BUDGET.windowSeconds;

export const challengeKey = (challengeId: string): TtlKey =>
  ownKey("mfa:login-challenge", challengeId);
export const attemptsKey = (challengeId: string): TtlKey =>
  attemptBudgetKey(ATTEMPT_BUDGET, challengeId);
export const userAttemptsKey = (userId: string): TtlKey =>
  attemptBudgetKey(USER_ATTEMPT_BUDGET, userId);

const CHALLENGE_METHODS = ["magic_link", "github"] as const;
export type ChallengeMethod = (typeof CHALLENGE_METHODS)[number];

type LoginChallenge = { userId: string; redirectUrl: string; method: ChallengeMethod };
type OpenedLoginChallenge = LoginChallenge & { challengeId: string };

const signChallengeId = Effect.fnUntraced(function* (challengeId: string) {
  const secret = yield* AuthApi.use((authApi) => authApi.secret);
  return yield* Effect.promise(() => makeSignature(challengeId, secret));
});

const challengeCookieAttributes = (maxAge: number) =>
  ({
    maxAge,
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: true,
  }) as const;

export type LoginChallengeCookie = {
  name: string;
  value: string;
  attributes: ReturnType<typeof challengeCookieAttributes>;
};

export const openLoginChallenge = Effect.fnUntraced(function* (challenge: LoginChallenge) {
  const challengeId = generateLoginChallengeId();
  yield* TtlStore.use((r) =>
    r.set(challengeKey(challengeId), JSON.stringify(challenge), CHALLENGE_TTL_SECONDS),
  );
  const signature = yield* signChallengeId(challengeId);
  return {
    name: LOGIN_CHALLENGE_COOKIE,
    value: `${challengeId}.${signature}`,
    attributes: challengeCookieAttributes(CHALLENGE_TTL_SECONDS),
  } satisfies LoginChallengeCookie;
});

export const readLoginChallengeState = Effect.fnUntraced(function* (headers: Headers) {
  return { pending: (yield* peekLoginChallenge(headers)) !== null };
});

export const peekLoginChallenge = Effect.fnUntraced(function* (headers: Headers) {
  const challengeId = yield* resolveChallengeId(headers);
  if (!challengeId) return null;
  const raw = yield* TtlStore.use((r) => r.get(challengeKey(challengeId)));
  return Option.getOrNull(
    Option.map(
      decodeStoredChallenge(raw),
      (challenge) => ({ ...challenge, challengeId }) satisfies OpenedLoginChallenge,
    ),
  );
});

export const consumeLoginChallenge = Effect.fnUntraced(function* (challengeId: string) {
  const raw = yield* TtlStore.use((r) => r.getAndDelete(challengeKey(challengeId)));
  if (raw === null) return yield* new ChallengeExpired();
  return clearCookieHeaders();
});

const expireLoginChallenge = Effect.fnUntraced(function* (challengeId: string) {
  yield* captureMessage("mfa: login challenge attempt budget exhausted", {
    level: "warning",
    tags: { component: "mfa-login-challenge" },
  });
  yield* TtlStore.use((r) => r.delete(challengeKey(challengeId))).pipe(
    Effect.catchTag("TtlStoreError", captureCause({ tags: { component: "mfa-login-challenge" } })),
  );
  return yield* new ChallengeExpired();
});

const spendChallengeAttempt = Effect.fnUntraced(
  function* (challengeId: string) {
    const { attemptsLeft } = yield* spendAttemptBudgetFailClosed(ATTEMPT_BUDGET, challengeId);
    return Effect.fnUntraced(function* (wrongCode: InvalidCode) {
      if (attemptsLeft === 0) return yield* expireLoginChallenge(challengeId);
      return yield* wrongCode;
    });
  },
  (spent, challengeId) =>
    Effect.catchTags(spent, {
      AttemptBudgetUnavailable: () => new Locked(),
      AttemptBudgetExhausted: () => expireLoginChallenge(challengeId),
    }),
);

const spendUserAttempt = (userId: string) =>
  spendAttemptBudgetFailClosed(USER_ATTEMPT_BUDGET, userId).pipe(
    Effect.catchTags({
      AttemptBudgetUnavailable: () => new Locked(),
      AttemptBudgetExhausted: () =>
        captureMessage("mfa: login attempt budget of the user exhausted", {
          level: "warning",
          tags: { component: USER_ATTEMPT_BUDGET.component },
        }).pipe(Effect.andThen(new Locked())),
    }),
  );

export const spendLoginAttempt = Effect.fnUntraced(function* (challenge: OpenedLoginChallenge) {
  yield* spendUserAttempt(challenge.userId);
  return yield* spendChallengeAttempt(challenge.challengeId);
});

export const resetLoginAttempts = (userId: string) =>
  TtlStore.use((r) => r.delete(userAttemptsKey(userId))).pipe(
    Effect.catchTag(
      "TtlStoreError",
      captureCause({ tags: { component: USER_ATTEMPT_BUDGET.component } }),
    ),
  );

const decodeStoredChallenge = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      userId: Schema.String.check(Schema.isNonEmpty()),
      redirectUrl: Schema.String,
      method: Schema.Literals(CHALLENGE_METHODS),
    }),
  ),
);

function clearCookieHeaders(): Headers {
  const headers = new Headers();
  headers.append(
    "set-cookie",
    serializeSetCookie(LOGIN_CHALLENGE_COOKIE, "", challengeCookieAttributes(0)),
  );
  return headers;
}

const resolveChallengeId = Effect.fnUntraced(function* (headers: Headers) {
  const raw = parseCookieHeader(headers.get("cookie") ?? "", LOGIN_CHALLENGE_COOKIE)[
    LOGIN_CHALLENGE_COOKIE
  ];
  if (!raw) return null;
  const separator = raw.lastIndexOf(".");
  if (separator < 1) return null;
  const challengeId = raw.slice(0, separator);
  const signature = raw.slice(separator + 1);
  return constantTimeEqual(signature, yield* signChallengeId(challengeId)) ? challengeId : null;
});
