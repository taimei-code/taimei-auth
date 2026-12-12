import { expect } from "bun:test";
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

export const hookContextOf = (authContext: object, overrides: object = {}) =>
  Object.assign(Object.create(Object.getPrototypeOf(authContext)), authContext, overrides);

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
        (error: unknown) => (isAPIError(error) ? error : undefined),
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
