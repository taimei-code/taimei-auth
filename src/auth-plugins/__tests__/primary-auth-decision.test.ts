import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Effect, Exit, Layer } from "effect";
import { auth } from "../../auth";
import { DbError, TtlStoreError } from "../../errors";
import { cleanupIssuedChallenges, enableMfaFor } from "../../mfa/__tests__/helpers";
import {
  browserCookieHeaders,
  followMagicLink,
  issuedSessionCookieCount,
  loginWithMagicLink,
  requestMagicLink,
} from "../../__tests__/session-helpers";
import {
  attemptsKey,
  challengeKey,
  peekLoginChallenge,
  readLoginChallengeState,
} from "../../mfa/totp/login-challenge";
import { type AppRuntime, getRuntime } from "../../runtime";
import { TtlStore } from "../../ttl-store-service";
import { SentryService } from "../../sentry";
import { auditRowsFor, partial, dbTest, withSpy } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { parseMfaChallengeSwitch } from "../../mfa/kill-switch";
import { MfaTotpRepo } from "../../mfa/totp/ports";
import { type ChallengeRefusal, enforceChallenge } from "../mfa-challenge";
import { primaryAuth } from "../primary-auth";
import type { PrimaryAuthRoute } from "../primary-auth-routes";
import { testKvStore, testTtlStore } from "../../__tests__/test-ttl-store";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { authApiWith } from "../../__tests__/test-layers";

const { run } = dbTest("primary-auth-decision-");
const sentry = recordSentry();
const expectMfaChallengeException = (count: number) => {
  expect(sentry.exceptions.length).toBe(count);
  for (const [, context] of sentry.exceptions)
    expect(context?.tags).toEqual({ component: "mfa-challenge" });
};
const withKillSwitchOff = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = process.env.MFA_CHALLENGE_ENABLED;
      process.env.MFA_CHALLENGE_ENABLED = "false";
      return original;
    }),
    () => body,
    (original) =>
      Effect.sync(() => {
        if (original === undefined) delete process.env.MFA_CHALLENGE_ENABLED;
        else process.env.MFA_CHALLENGE_ENABLED = original;
      }),
  );

const CHALLENGE_PAGE_PATH = "/auth/mfa";
const CONSUMER_CALLBACK = "https://app.example.com/dashboard";
const AUTH_ORIGIN = "http://localhost:3100";
const CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT = 1;

const issuedIds: string[] = [];
const trackChallengeFrom = (headers: Headers) =>
  peekLoginChallenge(headers).pipe(
    Effect.flatMap((opened) =>
      Effect.sync(() => {
        if (opened) issuedIds.push(opened.challengeId);
      }),
    ),
  );

const cleanupAll = () =>
  run(
    Effect.gen(function* () {
      yield* Effect.sync(() => {
        for (const key of issuedIds.flatMap((id) => [challengeKey(id), attemptsKey(id)]))
          testKvStore.delete(key);
        issuedIds.length = 0;
      });
      yield* cleanupIssuedChallenges();
      yield* (yield* TestDb).cleanup();
    }),
  );

const runPrimaryAuthHook = (
  providerId: string,
  session: { token: string },
  user: { id: string },
  runtime = getRuntime(),
) =>
  Effect.gen(function* () {
    const outcome = yield* Effect.promise(async () => {
      const authContext = await auth.$context;
      const responseHeaders = new Headers();
      responseHeaders.set("location", CONSUMER_CALLBACK);
      const newSessionUpdates: unknown[] = [];
      const ctx = {
        path: "/callback/:id",
        params: { id: providerId },
        responseHeaders,
        context: Object.assign(Object.create(Object.getPrototypeOf(authContext)), authContext, {
          newSession: { session, user },
          setNewSession: (value: unknown) => newSessionUpdates.push(value),
          responseHeaders,
          baseURL: AUTH_ORIGIN,
        }),
        setCookie: (name: string, value: string) => {
          responseHeaders.append("set-cookie", `${name}=${encodeURIComponent(value)}`);
        },
      };
      const afterHook = primaryAuth(runtime).hooks?.after?.[0];
      if (!afterHook) throw new Error("primary-auth plugin has no after hook");
      const thrown = await Promise.resolve(afterHook.handler(ctx as never)).then(
        () => undefined,
        (error: unknown) => error as { statusCode?: number; headers?: Headers },
      );
      return {
        redirectStatus: thrown?.statusCode,
        redirectedTo: thrown?.headers?.get("location") ?? null,
        newSessionUpdates,
        browserHeaders: browserCookieHeaders(new Response(null, { headers: responseHeaders })),
      };
    });
    yield* trackChallengeFrom(outcome.browserHeaders);
    return outcome;
  });

const withTtlStoreRejectingChallenges = <A, E, R>(body: () => Effect.Effect<A, E, R>) => {
  const originalSet = testTtlStore.set.bind(testTtlStore);
  return withSpy(
    () =>
      spyOn(testTtlStore, "set").mockImplementation((key, value, ttl) =>
        key.startsWith("mfa:login-challenge:")
          ? Promise.reject(new Error("challenge store unavailable"))
          : originalSet(key, value, ttl),
      ),
    body,
  );
};

describe("一次認証の後の MFA チャレンジの決定", () => {
  beforeEach(() => cleanupAll().then(() => sentry.reset()));
  afterAll(() => cleanupAll());

  const GITHUB: PrimaryAuthRoute = { _tag: "Mapped", method: "github" };
  const UNMAPPED_GITLAB: PrimaryAuthRoute = {
    _tag: "Unmapped",
    path: "/callback/:id",
    providerId: "gitlab",
  };
  const inputFor = (userId: string, route: PrimaryAuthRoute) => ({
    userId,
    sessionToken: "token-decision",
    route,
    location: CONSUMER_CALLBACK,
    killSwitch: parseMfaChallengeSwitch(undefined),
  });
  const ttlStoreUntouched = Layer.succeed(TtlStore, partial<TtlStore["Service"]>({}));
  const ttlStoreWith = (set: () => Effect.Effect<void, TtlStoreError>) =>
    Layer.succeed(TtlStore, partial<TtlStore["Service"]>({ set }));
  const authApiRecording = (deleted: string[]) =>
    authApiWith(() => ({
      secret: Effect.succeed("test-secret"),
      deleteSession: (token: string) =>
        Effect.sync(() => {
          deleted.push(token);
        }),
    }));
  const dyingSentry = Layer.succeed(
    SentryService,
    partial<SentryService["Service"]>({
      captureException: () => Effect.die(new Error("sentry down")),
    }),
  );
  const decide = <R>(input: ReturnType<typeof inputFor>, layer: Layer.Layer<R>) =>
    Effect.exit(enforceChallenge(input).pipe(Effect.provide(layer)));
  const refused = (reason: ChallengeRefusal) => Exit.succeed({ _tag: "Refuse" as const, reason });
  const mfaEnabledUser = (suffix: string) =>
    Effect.gen(function* () {
      const user = yield* (yield* TestDb).seedUser(suffix);
      return { user, enabled: yield* enableMfaFor(user) };
    });
  const mapsToChallengePage = (redirectedTo: string | null) =>
    expect(new URL(redirectedTo as string).pathname).toBe(CHALLENGE_PAGE_PATH);

  test("対応表に無い経路は、チャレンジを作らず理由 UnmappedRoute で拒否し、session を破棄して Sentry に warning を 1 件通報する", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-unmapped");
        const deleted: string[] = [];
        const exit = yield* decide(
          inputFor(user.id, UNMAPPED_GITLAB),
          Layer.mergeAll(ttlStoreUntouched, authApiRecording(deleted)),
        );
        expect(exit).toEqual(refused("UnmappedRoute"));
        expect(deleted).toEqual(["token-decision"]);
        expectMfaChallengeException(1);
        expect(sentry.exceptions[0]?.[1]?.level).toBe("warning");
        expect(String(sentry.exceptions[0]?.[0])).toContain(
          "unmapped primary auth route /callback/:id (id=gitlab)",
        );
      }),
    ));

  test("チャレンジの保存に失敗すると、理由 IssueFailed で拒否し、session を破棄して Sentry に 1 件通報する", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-issue");
        const deleted: string[] = [];
        const exit = yield* decide(
          inputFor(user.id, GITHUB),
          Layer.mergeAll(
            ttlStoreWith(() => new TtlStoreError({ cause: new Error("challenge store down") })),
            authApiRecording(deleted),
          ),
        );
        expect(exit).toEqual(refused("IssueFailed"));
        expect(deleted).toEqual(["token-decision"]);
        expectMfaChallengeException(1);
      }),
    ));

  test("Sentry が壊れていても、対応表に無い経路は理由 UnmappedRoute の拒否で完走し、session を破棄する", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-sentry");
        const deleted: string[] = [];
        const exit = yield* decide(
          inputFor(user.id, UNMAPPED_GITLAB),
          Layer.mergeAll(ttlStoreUntouched, authApiRecording(deleted), dyingSentry),
        );
        expect(exit).toEqual(refused("UnmappedRoute"));
        expect(deleted).toEqual(["token-decision"]);
      }),
    ));

  test("MFA を有効にした user の対応表にある経路は、チャレンジの cookie つきで決まり、session を破棄する", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-challenge");
        const deleted: string[] = [];
        const exit = yield* decide(
          inputFor(user.id, GITHUB),
          Layer.mergeAll(
            ttlStoreWith(() => Effect.void),
            authApiRecording(deleted),
          ),
        );
        expect(exit).toEqual(
          Exit.succeed({
            _tag: "Challenge" as const,
            cookie: expect.objectContaining({
              name: "__Host-mfa_login_challenge",
              value: expect.stringMatching(/.+/),
            }),
          }),
        );
        expect(deleted).toEqual(["token-decision"]);
        expectMfaChallengeException(0);
      }),
    ));

  test("チャレンジが要るかの判定の読み取りに失敗しても、必要と見なしてチャレンジの cookie つきで決め、session を破棄する", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputFor("user-decision-read-failure", GITHUB),
          Layer.mergeAll(
            Layer.succeed(
              MfaTotpRepo,
              partial<MfaTotpRepo["Service"]>({
                readMfaVerification: () =>
                  Effect.fail(new DbError({ cause: new Error("mfa_totp unavailable") })),
              }),
            ),
            ttlStoreWith(() => Effect.void),
            authApiRecording(deleted),
          ),
        );
        expect(exit).toEqual(
          Exit.succeed({
            _tag: "Challenge" as const,
            cookie: expect.objectContaining({ name: "__Host-mfa_login_challenge" }),
          }),
        );
        expect(deleted).toEqual(["token-decision"]);
        expectMfaChallengeException(1);
      }),
    ));

  test("Magic Link のログインは、MFA を有効にした user を 302 で /auth/mfa へ移し、チャレンジの cookie を付け、session は残さない", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-magic");
        const login = yield* loginWithMagicLink({
          email: user.email,
          callbackURL: CONSUMER_CALLBACK,
        });
        const browserHeaders = browserCookieHeaders(login.response);
        yield* trackChallengeFrom(browserHeaders);

        expect(login.response.status).toBe(302);
        expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
        expect(yield* readLoginChallengeState(browserHeaders)).toEqual({ pending: true });
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
      }),
    ));

  test("チャレンジの保存に失敗しても、302 で /auth/mfa へ移し、cookie 無しで session は残さず、Sentry に 1 件だけ通報する", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-issue-http");
        const link = yield* requestMagicLink({ email: user.email, callbackURL: CONSUMER_CALLBACK });

        const login = yield* withTtlStoreRejectingChallenges(() => followMagicLink(link));

        expect(login.response.status).toBe(302);
        expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(login.location?.toString()).not.toBe(CONSUMER_CALLBACK);
        expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
        expect(yield* readLoginChallengeState(browserCookieHeaders(login.response))).toEqual({
          pending: false,
        });
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
        expectMfaChallengeException(1);
      }),
    ));

  test("対応表に無い経路の一次認証も、302 で /auth/mfa へ移し、cookie 無しで session は残さず、Sentry に warning を 1 件だけ通報する", () =>
    run(
      Effect.gen(function* () {
        const { user, enabled } = yield* mfaEnabledUser("dec-unmapped-http");
        const outcome = yield* runPrimaryAuthHook("gitlab", enabled.session, user);

        expect(outcome.redirectStatus).toBe(302);
        mapsToChallengePage(outcome.redirectedTo);
        expect(outcome.newSessionUpdates).toEqual([null]);
        expect(yield* readLoginChallengeState(outcome.browserHeaders)).toEqual({ pending: false });
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
        expectMfaChallengeException(1);
        expect(sentry.exceptions[0]?.[1]?.level).toBe("warning");
      }),
    ));

  const runtimeDown = partial<AppRuntime>({
    runPromise: () => Promise.reject(new Error("runtime down")),
  });
  const hookWithRuntimeDown = (user: { id: string }, session: { token: string }) => {
    const errors: unknown[][] = [];
    return withSpy(
      () =>
        spyOn(console, "error").mockImplementation((...args: unknown[]) => {
          errors.push(args);
        }),
      () => runPrimaryAuthHook("github", session, user, runtimeDown),
    ).pipe(Effect.map((outcome) => ({ outcome, errors })));
  };

  test("runtime が使えず kill switch が止めていなければ、302 で /auth/mfa へ移し、cookie 無しで session は残さず、Sentry には送らない", () =>
    run(
      Effect.gen(function* () {
        const { user, enabled } = yield* mfaEnabledUser("dec-down");
        const { outcome, errors } = yield* hookWithRuntimeDown(user, enabled.session);

        expect(outcome.redirectStatus).toBe(302);
        mapsToChallengePage(outcome.redirectedTo);
        expect(outcome.newSessionUpdates).toEqual([null]);
        expect(yield* readLoginChallengeState(outcome.browserHeaders)).toEqual({ pending: false });
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
        expect(errors.map(([message]) => message)).toEqual(["[mfa-challenge] runtime unavailable"]);
        expectMfaChallengeException(0);
      }),
    ));

  test("kill switch が止めている時は、runtime が使えなくても素通しで、session を落とさない", () =>
    run(
      withKillSwitchOff(
        Effect.gen(function* () {
          const { user, enabled } = yield* mfaEnabledUser("dec-off-down");
          const { outcome } = yield* hookWithRuntimeDown(user, enabled.session);

          expect(outcome.redirectStatus).toBeUndefined();
          expect(outcome.newSessionUpdates).toEqual([]);
        }),
      ),
    ));

  test("kill switch が止めている時の決定は、MFA を有効にした user でも通し、session を破棄しない", () =>
    run(
      Effect.gen(function* () {
        const { user } = yield* mfaEnabledUser("dec-off-unit");
        const deleted: string[] = [];
        const exit = yield* withSpy(
          () => spyOn(Date, "now").mockReturnValue(CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT),
          () =>
            decide(
              { ...inputFor(user.id, GITHUB), killSwitch: parseMfaChallengeSwitch("false") },
              Layer.mergeAll(ttlStoreUntouched, authApiRecording(deleted)),
            ),
        );
        expect(exit).toEqual(Exit.succeed({ _tag: "Pass" as const }));
        expect(deleted).toEqual([]);
      }),
    ));
});
