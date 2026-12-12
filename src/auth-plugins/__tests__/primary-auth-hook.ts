import { expect } from "bun:test";
import type { BetterAuthPlugin } from "better-auth";
import { isAPIError } from "better-auth/api";
import { Effect } from "effect";
import { auth } from "../../auth";
import { browserCookieHeaders } from "../../__tests__/session-helpers";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { attemptsKey, challengeKey, peekLoginChallenge } from "../../mfa/totp/login-challenge";
import { getRuntime } from "../../runtime";
import { primaryAuth } from "../primary-auth";

export const CHALLENGE_PAGE_PATH = "/auth/mfa";
export const CONSUMER_CALLBACK = "https://app.example.com/dashboard";
const AUTH_ORIGIN = "http://localhost:3100";

const nonEmptyString = expect.stringMatching(/.+/);
export const challengeLoginCookie = expect.objectContaining({
  name: "__Host-mfa_login_challenge",
  value: nonEmptyString,
});
export const challengeLoginCookieNamed = expect.objectContaining({
  name: "__Host-mfa_login_challenge",
});

type AuthHook = NonNullable<NonNullable<BetterAuthPlugin["hooks"]>["after"]>[number];
type HookContext = Parameters<AuthHook["matcher"]>[0]["context"];

export const hookContextOf = (
  authContext: Awaited<typeof auth.$context>,
  overrides: object = {},
): HookContext =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- better-auth の AuthContext は betterAuth の option ごとに型が変わり、auth.$context の型は hook が受ける既定の option の型に代入できない
  ({ ...authContext, ...overrides }) as HookContext;

export const pathnameOf = (url: string | null) => url && new URL(url).pathname;

const issuedIds: string[] = [];

export const trackChallengeFrom = (headers: Headers) =>
  peekLoginChallenge(headers).pipe(
    Effect.flatMap((opened) =>
      Effect.sync(() => {
        if (opened) issuedIds.push(opened.challengeId);
      }),
    ),
  );

export const cleanupTrackedChallenges = Effect.sync(() => {
  for (const key of issuedIds.flatMap((id) => [challengeKey(id), attemptsKey(id)]))
    testKvStore.delete(key);
  issuedIds.length = 0;
});

export type PrimaryAuthHookOutcome = {
  redirectStatus: number | undefined;
  redirectedTo: string | null;
  newSessionUpdates: unknown[];
  browserHeaders: Headers;
};

export const runPrimaryAuthHook = (
  newSession: { session: { token: string }; user: Record<string, unknown> } | null,
  { runtime = getRuntime(), providerId = "github" } = {},
) =>
  Effect.gen(function* () {
    const outcome = yield* Effect.promise(async (): Promise<PrimaryAuthHookOutcome> => {
      const authContext = await auth.$context;
      const responseHeaders = new Headers();
      responseHeaders.set("location", CONSUMER_CALLBACK);
      const newSessionUpdates: unknown[] = [];

      const ctx = {
        path: "/callback/:id",
        params: { id: providerId },
        responseHeaders,
        context: hookContextOf(authContext, {
          newSession,
          setNewSession: (value: unknown) => newSessionUpdates.push(value),
          responseHeaders,
          baseURL: AUTH_ORIGIN,
        }),
        setCookie: (name: string, value: string) => {
          const cookie = `${name}=${encodeURIComponent(value)}`;
          responseHeaders.append("set-cookie", cookie);
          return cookie;
        },
        use: [],
      };

      const afterHook = primaryAuth(runtime).hooks?.after?.[0];
      if (!afterHook) throw new Error("primary-auth plugin has no after hook");
      expect(afterHook.matcher(ctx)).toBe(true);

      const thrown = await Promise.resolve(afterHook.handler(ctx)).then(
        () => undefined,
        (error: unknown) => {
          if (isAPIError(error)) return error;
          throw error;
        },
      );
      return {
        redirectStatus: thrown?.statusCode,
        redirectedTo: thrown ? new Headers(thrown.headers).get("location") : null,
        newSessionUpdates,
        browserHeaders: browserCookieHeaders(new Response(null, { headers: responseHeaders })),
      };
    });
    yield* trackChallengeFrom(outcome.browserHeaders);
    return outcome;
  });
