import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Effect, Exit, Layer } from "effect";
import { auth } from "../../auth";
import { AuthApiError, DbError, TtlStoreError } from "../../errors";
import { cleanupIssuedChallenges, enableMfaFor } from "../../mfa/__tests__/helpers";
import {
  browserCookieHeaders,
  countLiveSessions,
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
import { parseMfaChallengeSwitch } from "../../mfa/kill-switch";
import { parseMfaRegistrationState } from "../../mfa/policy";
import { MfaTotpRepo } from "../../mfa/totp/ports";
import { withWaitUntil } from "../../background";
import { type AppRuntime, getRuntime } from "../../runtime";
import { TtlStore } from "../../ttl-store-service";
import { SentryService } from "../../sentry";
import { auditRowsFor, partial, dbTest, withSpy } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import {
  type ChallengeRefusal,
  decideWhenRuntimeUnavailable,
  enforceChallenge,
  KILL_SWITCH_REPORT_INTERVAL_MS,
} from "../mfa-challenge";
import { primaryAuth } from "../primary-auth";
import type { PrimaryAuthRoute } from "../primary-auth-routes";
import { testKvStore, testTtlStore } from "../../__tests__/test-ttl-store";
import { nextKillSwitchReportWindow } from "../../__tests__/kill-switch-report-window";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { authApiWith } from "../../__tests__/test-layers";

const P = "mfa-plugin-";
const { run } = dbTest(P);
const sentry = recordSentry();
const killSwitchWarnings = () =>
  sentry.messages.filter((capture) => capture.context?.tags?.component === "mfa-challenge");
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
const withClockAt = <A, E, R>(at: number, body: Effect.Effect<A, E, R>) =>
  withSpy(
    () => spyOn(Date, "now").mockReturnValue(at),
    () => body,
  );

const CHALLENGE_PAGE_PATH = "/auth/mfa";
const CONSUMER_CALLBACK = "https://app.example.com/dashboard";
const AUTH_ORIGIN = "http://localhost:3100";

const issuedIds: string[] = [];
const trackChallengeFrom = (headers: Headers) =>
  peekLoginChallenge(headers).pipe(
    Effect.flatMap((opened) =>
      Effect.sync(() => {
        if (opened) issuedIds.push(opened.challengeId);
      }),
    ),
  );
const cleanupTrackedChallenges = Effect.sync(() => {
  for (const key of issuedIds.flatMap((id) => [challengeKey(id), attemptsKey(id)]))
    testKvStore.delete(key);
  issuedIds.length = 0;
});

const cleanupAll = () =>
  run(
    Effect.gen(function* () {
      yield* cleanupTrackedChallenges;
      yield* cleanupIssuedChallenges();
      yield* (yield* TestDb).cleanup();
    }),
  );

type OAuthCallbackOutcome = {
  redirectStatus: number | undefined;
  redirectedTo: string | null;
  newSessionUpdates: unknown[];
  browserHeaders: Headers;
};

const runOAuthCallbackHook = (
  newSession: { session: { token: string }; user: Record<string, unknown> } | null,
  runtime = getRuntime(),
) =>
  Effect.gen(function* () {
    const outcome = yield* Effect.promise(async (): Promise<OAuthCallbackOutcome> => {
      const authContext = await auth.$context;
      const responseHeaders = new Headers();
      responseHeaders.set("location", CONSUMER_CALLBACK);
      const newSessionUpdates: unknown[] = [];

      const ctx = {
        path: "/callback/:id",
        params: { id: "github" },
        responseHeaders,
        context: Object.assign(Object.create(Object.getPrototypeOf(authContext)), authContext, {
          newSession,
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
      expect(afterHook.matcher(ctx as never)).toBe(true);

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

describe("チャレンジ強制プラグイン", () => {
  beforeEach(() => cleanupAll().then(() => sentry.reset()));
  afterAll(() => cleanupAll());

  test("magic link → 302 /auth/mfa", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("h03");
        yield* enableMfaFor(user);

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
        expect(yield* peekLoginChallenge(browserHeaders)).toMatchObject({
          userId: user.id,
          redirectUrl: CONSUMER_CALLBACK,
          method: "magic_link",
        });
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
      }),
    ));

  test("MFA 未設定 → callbackURL へ 302", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("h08");

        const login = yield* loginWithMagicLink({
          email: user.email,
          callbackURL: CONSUMER_CALLBACK,
        });

        expect(login.response.status).toBe(302);
        expect(login.location?.toString()).toBe(CONSUMER_CALLBACK);
        expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(1);
        expect(yield* readLoginChallengeState(browserCookieHeaders(login.response))).toEqual({
          pending: false,
        });
      }),
    ));

  test("チャレンジの発行に失敗すると fail-closed", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("e12");
        yield* enableMfaFor(user);
        const link = yield* requestMagicLink({ email: user.email, callbackURL: CONSUMER_CALLBACK });
        const originalSet = testTtlStore.set.bind(testTtlStore);

        const login = yield* withSpy(
          () =>
            spyOn(testTtlStore, "set").mockImplementation((key, value, ttl) => {
              if (key.startsWith("mfa:login-challenge:")) {
                return Promise.reject(new Error("challenge store unavailable"));
              }
              return originalSet(key, value, ttl);
            }),
          () => followMagicLink(link),
        );

        expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(login.location?.toString()).not.toBe(CONSUMER_CALLBACK);
        expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
        expect(yield* readLoginChallengeState(browserCookieHeaders(login.response))).toEqual({
          pending: false,
        });
        expectMfaChallengeException(1);
      }),
    ));

  test("deleteSession に失敗すると fail-closed", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("e13");
        yield* enableMfaFor(user);
        const authContext = yield* Effect.promise(() => auth.$context);

        const login = yield* withSpy(
          () =>
            spyOn(authContext.internalAdapter, "deleteSession").mockRejectedValue(
              new Error("session store unavailable"),
            ),
          () =>
            Effect.gen(function* () {
              const login = yield* loginWithMagicLink({
                email: user.email,
                callbackURL: CONSUMER_CALLBACK,
              });
              yield* trackChallengeFrom(browserCookieHeaders(login.response));
              return login;
            }),
        );

        expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
        expect(yield* readLoginChallengeState(browserCookieHeaders(login.response))).toEqual({
          pending: true,
        });
        expectMfaChallengeException(1);
      }),
    ));

  test("kill switch off → warning は再通知間隔ごとに 1 回", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("d11");
        const enabled = yield* enableMfaFor(user);

        yield* withKillSwitchOff(
          Effect.gen(function* () {
            const first = yield* loginWithMagicLink({
              email: user.email,
              callbackURL: CONSUMER_CALLBACK,
            });
            const second = yield* loginWithMagicLink({
              email: user.email,
              callbackURL: CONSUMER_CALLBACK,
            });

            for (const login of [first, second]) {
              expect(login.location?.toString()).toBe(CONSUMER_CALLBACK);
              expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(1);
            }
            expect(killSwitchWarnings().length).toBe(1);
            expect(killSwitchWarnings()[0]?.message).toBe(
              "mfa: challenge enforcement disabled by kill switch",
            );
            expect(killSwitchWarnings()[0]?.context?.level).toBe("warning");

            const afterInterval = nextKillSwitchReportWindow();
            yield* withClockAt(
              afterInterval,
              runOAuthCallbackHook({
                session: { token: enabled.session.token },
                user: { id: user.id },
              }),
            );

            expect(killSwitchWarnings().length).toBe(2);
          }),
        );
      }),
    ));

  const ISSUED = { session: { token: "token-down" }, user: { id: "user-down" } };
  const runHookWithRuntimeDown = () =>
    withSpy(
      () => spyOn(console, "error").mockImplementation(() => {}),
      () =>
        runOAuthCallbackHook(
          ISSUED,
          partial<AppRuntime>({ runPromise: () => Promise.reject(new Error("runtime down")) }),
        ),
    );

  test("runtime 不在 + kill switch on → session を落として 302 /auth/mfa、チャレンジ cookie は出ない", () =>
    run(
      Effect.gen(function* () {
        const outcome = yield* runHookWithRuntimeDown();
        expect(outcome.redirectStatus).toBe(302);
        expect(new URL(outcome.redirectedTo as string).pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(outcome.newSessionUpdates).toEqual([null]);
        expect(yield* readLoginChallengeState(outcome.browserHeaders)).toEqual({
          pending: false,
        });
      }),
    ));

  test("runtime 不在 + kill switch off → 素通し", () =>
    run(
      withKillSwitchOff(
        Effect.gen(function* () {
          const outcome = yield* runHookWithRuntimeDown();
          expect(outcome.redirectStatus).toBeUndefined();
          expect(outcome.newSessionUpdates).toEqual([]);
        }),
      ),
    ));

  test("チャレンジの判定で runtime が使えなくても、kill switch off なら sign_in の記帳を試みる", () =>
    run(
      withKillSwitchOff(
        Effect.gen(function* () {
          const user = yield* (yield* TestDb).seedUser("down-once");
          const live = getRuntime();
          const background: Promise<unknown>[] = [];
          let calls = 0;
          const failsOnce = partial<AppRuntime>({
            runPromise: ((effect: Parameters<AppRuntime["runPromise"]>[0]) =>
              calls++ === 0
                ? Promise.reject(new Error("runtime down"))
                : withWaitUntil(
                    (promise) => background.push(promise),
                    () => live.runPromise(effect),
                  )) as AppRuntime["runPromise"],
          });
          yield* withSpy(
            () => spyOn(console, "error").mockImplementation(() => {}),
            () =>
              runOAuthCallbackHook(
                { session: { token: "token-down-once" }, user: { id: user.id } },
                failsOnce,
              ),
          );
          yield* Effect.promise(() => Promise.all(background));
          expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(1);
        }),
      ),
    ));

  test("MFA の登録状態を読めない時は、session を確立せずチャレンジの画面へ移し、sign_in を記帳しない", () =>
    run(
      Effect.gen(function* () {
        const user = yield* (yield* TestDb).seedUser("unreadable-mfa");
        const enabled = yield* enableMfaFor(user);
        const live = getRuntime();
        const background: Promise<unknown>[] = [];
        const unreadableMfa = Layer.effect(
          MfaTotpRepo,
          Effect.map(MfaTotpRepo, (repo) =>
            MfaTotpRepo.of({
              ...repo,
              readMfaVerification: () =>
                Effect.fail(new DbError({ cause: new Error("mfa_totp unavailable") })),
            }),
          ),
        );
        const runtime = partial<AppRuntime>({
          runPromise: ((effect: Parameters<AppRuntime["runPromise"]>[0]) =>
            withWaitUntil(
              (promise) => background.push(promise),
              () => live.runPromise(Effect.provide(effect, unreadableMfa)),
            )) as AppRuntime["runPromise"],
        });

        const outcome = yield* runOAuthCallbackHook(
          { session: { token: enabled.session.token }, user: { id: user.id } },
          runtime,
        );
        yield* Effect.promise(() => Promise.all(background));

        expect(outcome.redirectStatus).toBe(302);
        expect(new URL(outcome.redirectedTo as string).pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(outcome.newSessionUpdates).toEqual([null]);
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
      }),
    ));

  test("session を作らない OAuth の callback (連携の追加) ではチャレンジを出さない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("r02");
        const enabled = yield* enableMfaFor(user);

        const linking = yield* runOAuthCallbackHook(null);

        expect(linking.redirectedTo).toBeNull();
        expect(linking.newSessionUpdates).toEqual([]);
        expect(yield* countLiveSessions([enabled.session.token])).toBe(1);

        const signingIn = yield* runOAuthCallbackHook({
          session: { token: enabled.session.token },
          user: { id: user.id },
        });

        expect(signingIn.redirectStatus).toBe(302);
        expect(new URL(signingIn.redirectedTo as string).pathname).toBe(CHALLENGE_PAGE_PATH);
        expect(signingIn.newSessionUpdates).toEqual([null]);
        expect(yield* countLiveSessions([enabled.session.token])).toBe(0);
      }),
    ));

  test("kill switch で止めている時は、MFA の有効な user も session が確立し、sign_in を 1 行記帳する", () =>
    run(
      withKillSwitchOff(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const user = yield* db.seedUser("kill-switch-sign-in");
          yield* enableMfaFor(user);

          const login = yield* loginWithMagicLink({
            email: user.email,
            callbackURL: CONSUMER_CALLBACK,
          });

          expect(login.location?.href).toBe(CONSUMER_CALLBACK);
          expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(1);
          expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(1);
        }),
      ),
    ));
});

describe("enforceChallenge (program 単体)", () => {
  beforeEach(() => sentry.reset());

  const GITHUB: PrimaryAuthRoute = { _tag: "Mapped", method: "github" };
  const UNMAPPED_GITLAB: PrimaryAuthRoute = {
    _tag: "Unmapped",
    path: "/callback/:id",
    providerId: "gitlab",
  };
  const inputWith = (route: PrimaryAuthRoute = GITHUB) => ({
    userId: "user-unit",
    sessionToken: "token-unit",
    route,
    location: CONSUMER_CALLBACK,
    killSwitch: parseMfaChallengeSwitch(undefined),
  });
  const killSwitchOff = () => ({ ...inputWith(), killSwitch: parseMfaChallengeSwitch("false") });
  const killSwitchUnreadable = () => ({
    ...inputWith(),
    killSwitch: parseMfaChallengeSwitch("fasle"),
  });
  const enrollment = (row: { verifiedAt: Date | null } | undefined) =>
    Layer.succeed(
      MfaTotpRepo,
      partial<MfaTotpRepo["Service"]>({
        readMfaVerification: () => Effect.succeed(parseMfaRegistrationState(row)),
      }),
    );
  const mfaEnabled = enrollment({ verifiedAt: new Date() });
  const failingRepo = Layer.succeed(
    MfaTotpRepo,
    partial<MfaTotpRepo["Service"]>({
      readMfaVerification: () =>
        Effect.fail(new DbError({ cause: new Error("mfa_totp unavailable") })),
    }),
  );
  const repoUntouched = Layer.succeed(MfaTotpRepo, partial<MfaTotpRepo["Service"]>({}));
  const ttlStoreUntouched = Layer.succeed(TtlStore, partial<TtlStore["Service"]>({}));
  const untouched = Layer.mergeAll(
    ttlStoreUntouched,
    authApiWith(() => ({
      secret: Effect.die(new Error("test: AuthApi.secret は呼ばれない")),
      deleteSession: () => Effect.die(new Error("test: AuthApi.deleteSession は呼ばれない")),
    })),
  );
  const ttlStoreWith = (set: () => Effect.Effect<void, TtlStoreError>) =>
    Layer.succeed(TtlStore, partial<TtlStore["Service"]>({ set }));
  const authApiDeleting = (deleteSession: (token: string) => Effect.Effect<void, AuthApiError>) =>
    authApiWith(() => ({ secret: Effect.succeed("test-secret"), deleteSession }));
  const authApiRecording = (deleted: string[]) =>
    authApiDeleting((token) =>
      Effect.sync(() => {
        deleted.push(token);
      }),
    );
  const interventionSucceeds = (deleted: string[]) =>
    Layer.mergeAll(
      ttlStoreWith(() => Effect.void),
      authApiRecording(deleted),
    );
  const decide = <R>(input: ReturnType<typeof inputWith>, layer: Layer.Layer<R>) =>
    Effect.exit(enforceChallenge(input).pipe(Effect.provide(layer)));
  const dyingSentry = (method: "captureException" | "captureMessage") =>
    Layer.succeed(
      SentryService,
      partial<SentryService["Service"]>({ [method]: () => Effect.die(new Error("sentry down")) }),
    );
  const PASS = Exit.succeed({ _tag: "Pass" } as const);
  const challengeWithCookie = Exit.succeed({
    _tag: "Challenge" as const,
    cookie: expect.objectContaining({
      name: "__Host-mfa_login_challenge",
      value: expect.stringMatching(/.+/),
    }),
  });
  const refused = (reason: ChallengeRefusal) => Exit.succeed({ _tag: "Refuse" as const, reason });
  const _programNeverFails: [Effect.Error<ReturnType<typeof enforceChallenge>>] extends [never]
    ? true
    : never = true;

  test("介入成功: Challenge { cookie } と deleteSession(token) 1 回", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputWith(),
          Layer.mergeAll(mfaEnabled, interventionSucceeds(deleted)),
        );
        expect(exit).toEqual(challengeWithCookie);
        expect(deleted).toEqual(["token-unit"]);
        expectMfaChallengeException(0);
      }),
    ));

  test("MFA 未有効は Pass、介入の副作用は 0 回", () =>
    run(
      Effect.gen(function* () {
        const exit = yield* decide(
          inputWith(),
          Layer.mergeAll(enrollment({ verifiedAt: null }), untouched),
        );
        expect(exit).toEqual(PASS);
        expectMfaChallengeException(0);
      }),
    ));

  test("Unmapped でも MFA 未有効なら Pass、介入の副作用は 0 回", () =>
    run(
      Effect.gen(function* () {
        const exit = yield* decide(
          inputWith(UNMAPPED_GITLAB),
          Layer.mergeAll(enrollment({ verifiedAt: null }), untouched),
        );
        expect(exit).toEqual(PASS);
        expectMfaChallengeException(0);
      }),
    ));

  test("未知 provider は fail-closed: Refuse { UnmappedRoute }、deleteSession 1 回、TTL store 0 回、Sentry warning 1 件", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputWith(UNMAPPED_GITLAB),
          Layer.mergeAll(mfaEnabled, ttlStoreUntouched, authApiRecording(deleted)),
        );
        expect(exit).toEqual(refused("UnmappedRoute"));
        expect(deleted).toEqual(["token-unit"]);
        expectMfaChallengeException(1);
        expect(sentry.exceptions[0]?.[1]?.level).toBe("warning");
        expect(String(sentry.exceptions[0]?.[0])).toContain(
          "unmapped primary auth route /callback/:id (id=gitlab)",
        );
      }),
    ));

  test("判定の +1 SELECT が失敗しても fail-closed (介入はそのまま進む)", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputWith(),
          Layer.mergeAll(failingRepo, interventionSucceeds(deleted)),
        );
        expect(exit).toEqual(challengeWithCookie);
        expect(deleted).toEqual(["token-unit"]);
        expectMfaChallengeException(1);
      }),
    ));

  test("チャレンジ発行失敗: Refuse { IssueFailed } でも deleteSession は 1 回", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputWith(),
          Layer.mergeAll(
            mfaEnabled,
            ttlStoreWith(() => new TtlStoreError({ cause: new Error("challenge store down") })),
            authApiRecording(deleted),
          ),
        );
        expect(exit).toEqual(refused("IssueFailed"));
        expect(deleted).toEqual(["token-unit"]);
        expectMfaChallengeException(1);
      }),
    ));

  test("deleteSession 失敗: 発行済みの cookie は失わない", () =>
    run(
      Effect.gen(function* () {
        const exit = yield* decide(
          inputWith(),
          Layer.mergeAll(
            mfaEnabled,
            ttlStoreWith(() => Effect.void),
            authApiDeleting(() => new AuthApiError({ cause: new Error("session store down") })),
          ),
        );
        expect(exit).toEqual(challengeWithCookie);
        expectMfaChallengeException(1);
      }),
    ));

  test("Sentry backend の defect でも介入経路は Refuse で完走する", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          inputWith(UNMAPPED_GITLAB),
          Layer.mergeAll(
            mfaEnabled,
            ttlStoreUntouched,
            authApiRecording(deleted),
            dyingSentry("captureException"),
          ),
        );
        expect(exit).toEqual(refused("UnmappedRoute"));
        expect(deleted).toEqual(["token-unit"]);
      }),
    ));

  test("kill switch off は Pass、判定も介入も 0 回", () =>
    run(
      Effect.gen(function* () {
        const deleted: string[] = [];
        const exit = yield* decide(
          killSwitchOff(),
          Layer.mergeAll(repoUntouched, ttlStoreUntouched, authApiRecording(deleted)),
        );
        expect(exit).toEqual(PASS);
        expect(deleted).toEqual([]);
        expectMfaChallengeException(0);
      }),
    ));

  test("Sentry backend の defect でも kill switch off は Pass (kill switch が無効化されない)", () =>
    run(
      Effect.gen(function* () {
        const t0 = nextKillSwitchReportWindow();
        const exit = yield* withClockAt(
          t0,
          decide(
            killSwitchOff(),
            Layer.mergeAll(mfaEnabled, untouched, dyingSentry("captureMessage")),
          ),
        );
        expect(exit).toEqual(PASS);
      }),
    ));

  test("読めない値の通報は、止めている時の通報とは別の間隔で鳴り、強制は続く", () =>
    run(
      Effect.gen(function* () {
        const layer = Layer.mergeAll(enrollment({ verifiedAt: null }), untouched);
        const t0 = nextKillSwitchReportWindow();

        yield* withClockAt(t0, decide(killSwitchUnreadable(), layer));
        expect(killSwitchWarnings().map(({ message }) => message)).toEqual([
          "mfa: MFA_CHALLENGE_ENABLED is unreadable, so challenge enforcement stays on",
        ]);

        yield* withClockAt(t0, decide(killSwitchOff(), layer));
        expect(killSwitchWarnings().map(({ message }) => message)).toEqual([
          "mfa: MFA_CHALLENGE_ENABLED is unreadable, so challenge enforcement stays on",
          "mfa: challenge enforcement disabled by kill switch",
        ]);

        const deleted: string[] = [];
        const exit = yield* withClockAt(
          t0,
          decide(killSwitchUnreadable(), Layer.mergeAll(mfaEnabled, interventionSucceeds(deleted))),
        );
        expect(exit).toEqual(challengeWithCookie);
        expect(deleted).toEqual(["token-unit"]);
        expect(killSwitchWarnings().length).toBe(2);
      }),
    ));

  test("再通知の境界: 初回で鳴り、INTERVAL - 1 では鳴らず、ちょうど INTERVAL で鳴る", () =>
    run(
      Effect.gen(function* () {
        const layer = Layer.mergeAll(mfaEnabled, untouched);
        const t0 = nextKillSwitchReportWindow();
        const at = (offset: number) =>
          withClockAt(t0 + offset, decide(killSwitchOff(), layer)).pipe(
            Effect.map(() => killSwitchWarnings().length),
          );

        expect(yield* at(0)).toBe(1);
        expect(killSwitchWarnings()[0]?.message).toBe(
          "mfa: challenge enforcement disabled by kill switch",
        );
        expect(killSwitchWarnings()[0]?.context?.level).toBe("warning");
        expect(yield* at(KILL_SWITCH_REPORT_INTERVAL_MS - 1)).toBe(1);
        expect(yield* at(KILL_SWITCH_REPORT_INTERVAL_MS)).toBe(2);
      }),
    ));
});

describe("decideWhenRuntimeUnavailable", () => {
  test.each([
    ["強制している", undefined],
    ["読めない値で強制している", "fasle"],
  ])("kill switch が%s時は RuntimeUnavailable の理由で拒否する", (_, raw) => {
    expect(decideWhenRuntimeUnavailable(parseMfaChallengeSwitch(raw))).toEqual({
      _tag: "Refuse",
      reason: "RuntimeUnavailable",
    });
  });

  test("kill switch が止めていれば通す", () => {
    expect(decideWhenRuntimeUnavailable(parseMfaChallengeSwitch("false"))).toEqual({
      _tag: "Pass",
    });
  });
});
