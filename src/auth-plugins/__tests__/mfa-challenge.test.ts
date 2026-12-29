import { describe, expect, spyOn } from "bun:test";
import { Effect, Exit, Layer } from "effect";
import { auth } from "../../auth";
import { withWaitUntil } from "../../background";
import { AuthApiError, DbError, TtlStoreError } from "../../errors";
import { parseMfaChallengeSwitch } from "../../mfa/kill-switch";
import { parseMfaRegistrationState } from "../../mfa/policy";
import { seedMfaUser } from "../../mfa/__tests__/helpers";
import { peekLoginChallenge, readLoginChallengeState } from "../../mfa/totp/login-challenge";
import { MfaTotpRepo } from "../../repositories";
import { type AppRuntime, getRuntime } from "../../runtime";
import { Sentry } from "../../sentry";
import { TtlStore } from "../../ttl-store-service";
import { nextKillSwitchReportWindow } from "../../__tests__/kill-switch-report-window";
import { auditRowsFor, partial, runtimeWith, setEnv, withSpy } from "../../__tests__/live-runner";
import { dbSuite } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import {
  browserCookieHeaders,
  countLiveSessions,
  issuedSessionCookieCount,
  loginWithMagicLink,
} from "../../__tests__/session-helpers";
import { authApiWith } from "../../__tests__/test-layers";
import { testTtlStore } from "../../__tests__/test-ttl-store";
import { enforceChallenge, KILL_SWITCH_REPORT_INTERVAL_MS } from "../mfa-challenge";
import type { PrimaryAuthRoute } from "../primary-auth-routes";
import {
  CHALLENGE_PAGE_PATH,
  CONSUMER_CALLBACK,
  pathnameOf,
  type PrimaryAuthHookOutcome,
  runPrimaryAuthHook,
} from "./primary-auth-hook";
import { seedUser } from "../../__tests__/test-db";

const { it } = dbSuite("mfa-plugin-");
const sentry = recordSentry();

const STOPPED_REPORT = "mfa: challenge enforcement disabled by kill switch";
const UNREADABLE_REPORT =
  "mfa: MFA_CHALLENGE_ENABLED is unreadable, so challenge enforcement stays on";
const WARNING = { level: "warning" as const, tags: { component: "mfa-challenge" } };

const expectReportedExceptions = (count: number) =>
  expect(sentry.exceptions.map(([, context]) => context)).toEqual(
    Array.from({ length: count }, () => WARNING),
  );

const withKillSwitch = <A, E, R>(value: string, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => setEnv({ MFA_CHALLENGE_ENABLED: value })),
    () => body,
    (restore) => Effect.sync(restore),
  );

const atClock = <A, E, R>(at: number, body: Effect.Effect<A, E, R>) =>
  withSpy(
    () => spyOn(Date, "now").mockReturnValue(at),
    () => body,
  );

const signIn = (email: string) => loginWithMagicLink({ email, callbackURL: CONSUMER_CALLBACK });

const expectMovedToChallengePage = (outcome: PrimaryAuthHookOutcome) => {
  expect(outcome.redirectStatus).toBe(302);
  expect(pathnameOf(outcome.redirectedTo)).toBe(CHALLENGE_PAGE_PATH);
  expect(outcome.newSessionUpdates).toEqual([null]);
};

type Broken = {
  readonly repo?: Layer.Layer<MfaTotpRepo, never, MfaTotpRepo>;
  readonly failFirstCall?: boolean;
};

const runtimeRunningWithBackground = ({ repo, failFirstCall }: Broken) => {
  const live = getRuntime();
  const background: Promise<unknown>[] = [];
  let calls = 0;
  const runtime = runtimeWith({
    runPromise: (effect, options) =>
      failFirstCall && calls++ === 0
        ? Promise.reject(new Error("runtime down"))
        : withWaitUntil(
            (promise) => background.push(promise),
            () => live.runPromise(repo ? Effect.provide(effect, repo) : effect, options),
          ),
  });
  return { runtime, settled: Effect.promise(() => Promise.all(background)) };
};

const hookLoggingConsole = (
  newSession: Parameters<typeof runPrimaryAuthHook>[0],
  runtime: AppRuntime,
) => {
  const errors: unknown[] = [];
  return withSpy(
    () =>
      spyOn(console, "error").mockImplementation((message: unknown) => {
        errors.push(message);
      }),
    () => runPrimaryAuthHook(newSession, { runtime }),
  ).pipe(Effect.map((outcome) => ({ outcome, errors })));
};

const authContext = await auth.$context;

describe("一次認証の後の MFA チャレンジ (hook)", () => {
  it("MFA を有効にした user の Magic Link のログインは /auth/mfa へ移り、チャレンジの cookie が付き、session も sign_in も残らない", function* () {
    const { user } = yield* seedMfaUser("magic");

    const login = yield* signIn(user.email);
    const browser = browserCookieHeaders(login.response);

    expect(login.response.status).toBe(302);
    expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
    expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
    expect(yield* readLoginChallengeState(browser)).toEqual({ pending: true });
    expect(yield* peekLoginChallenge(browser)).toMatchObject({
      userId: user.id,
      redirectUrl: CONSUMER_CALLBACK,
      method: "magic_link",
    });
    expect(yield* auditRowsFor(user.id, "sign_in")).toEqual([]);
  });

  const originalSet = testTtlStore.set.bind(testTtlStore);
  it.each([
    [
      "チャレンジの保存",
      () =>
        spyOn(testTtlStore, "set").mockImplementation((key, value, ttl) =>
          key.startsWith("mfa:login-challenge:")
            ? Promise.reject(new Error("challenge store unavailable"))
            : originalSet(key, value, ttl),
        ),
      false,
    ],
    [
      "session の破棄",
      () =>
        spyOn(authContext.internalAdapter, "deleteSession").mockRejectedValue(
          new Error("session store unavailable"),
        ),
      true,
    ],
  ] as const)(
    "%sに失敗しても /auth/mfa へ移り、session の cookie を渡さず、Sentry に 1 件通報する",
    function* ([, breaking, pending]) {
      const { user } = yield* seedMfaUser(`broken-${pending}`);

      const login = yield* withSpy(breaking, () => signIn(user.email));

      expect(login.location?.pathname).toBe(CHALLENGE_PAGE_PATH);
      expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(0);
      expect(yield* readLoginChallengeState(browserCookieHeaders(login.response))).toEqual({
        pending,
      });
      expect(yield* auditRowsFor(user.id, "sign_in")).toEqual([]);
      expectReportedExceptions(1);
    },
  );

  it("kill switch で止めている時は、MFA を有効にした user も session が確立し、sign_in を 1 行記帳する", function* () {
    const { user } = yield* seedMfaUser("stopped");

    const login = yield* withKillSwitch("false", signIn(user.email));

    expect(login.location?.href).toBe(CONSUMER_CALLBACK);
    expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(1);
    expect(yield* auditRowsFor(user.id, "sign_in")).toHaveLength(1);
  });

  it("kill switch の設定値が読めない時は /auth/mfa へ移し、値を含まない、環境変数を名指しした warning を 1 件通報する", function* () {
    const enabled = yield* seedMfaUser("unreadable-switch");

    const outcome = yield* withKillSwitch(
      "fasle",
      atClock(nextKillSwitchReportWindow(), runPrimaryAuthHook(enabled)),
    );

    expectMovedToChallengePage(outcome);
    expect(sentry.messages).toEqual([{ message: UNREADABLE_REPORT, context: WARNING }]);
  });

  it("対応表に無い経路の一次認証も /auth/mfa へ移し、cookie も session も残さず、経路を名指しした warning を 1 件通報する", function* () {
    const enabled = yield* seedMfaUser("unmapped");

    const outcome = yield* runPrimaryAuthHook(enabled, { providerId: "gitlab" });

    expectMovedToChallengePage(outcome);
    expect(yield* readLoginChallengeState(outcome.browserHeaders)).toEqual({ pending: false });
    expect(yield* auditRowsFor(enabled.user.id, "sign_in")).toEqual([]);
    expectReportedExceptions(1);
    expect(String(sentry.exceptions[0]?.[0])).toContain(
      "unmapped primary auth route /callback/:id (id=gitlab)",
    );
  });

  it("MFA の登録状態を読めない時は、session を確立せず /auth/mfa へ移し、sign_in を記帳しない", function* () {
    const enabled = yield* seedMfaUser("unreadable-mfa");
    const { runtime, settled } = runtimeRunningWithBackground({ repo: unreadable });

    const outcome = yield* runPrimaryAuthHook(enabled, { runtime });
    yield* settled;

    expectMovedToChallengePage(outcome);
    expect(yield* auditRowsFor(enabled.user.id, "sign_in")).toEqual([]);
  });

  it("session を作らない OAuth の callback (連携の追加) ではチャレンジを出さず、ログインの callback では session を破棄する", function* () {
    const enabled = yield* seedMfaUser("linking");

    const linking = yield* runPrimaryAuthHook(null);

    expect(linking.redirectedTo).toBeNull();
    expect(linking.newSessionUpdates).toEqual([]);
    expect(yield* countLiveSessions([enabled.session.token])).toBe(1);

    expectMovedToChallengePage(yield* runPrimaryAuthHook(enabled));
    expect(yield* countLiveSessions([enabled.session.token])).toBe(0);
  });
});

describe("MFA チャレンジの判定で runtime が使えない時", () => {
  const rejecting = runtimeWith({ runPromise: () => Promise.reject(new Error("runtime down")) });
  const throwing = runtimeWith({
    runPromise: () => {
      throw new Error("runtime down");
    },
  });

  it.each([
    ["強制していて呼び出しが失敗する", "true", rejecting],
    ["強制していて呼び出しがその場で投げる", "true", throwing],
    ["設定値が読めず呼び出しが失敗する", "fasle", rejecting],
  ] as const)(
    "%s時は /auth/mfa へ移し、cookie も session も残さず、console にだけ残す",
    function* ([name, value, runtime]) {
      const enabled = yield* seedMfaUser(`down-${name}`);

      const { outcome, errors } = yield* withKillSwitch(
        value,
        hookLoggingConsole(enabled, runtime),
      );

      expectMovedToChallengePage(outcome);
      expect(yield* readLoginChallengeState(outcome.browserHeaders)).toEqual({ pending: false });
      expect(yield* auditRowsFor(enabled.user.id, "sign_in")).toEqual([]);
      expect(errors).toEqual(["[mfa-challenge] runtime unavailable"]);
      expectReportedExceptions(0);
    },
  );

  it("kill switch で止めていれば素通しし、判定と sign_in の記帳の失敗を両方 console に残す", function* () {
    const enabled = yield* seedMfaUser("down-stopped");

    const { outcome, errors } = yield* withKillSwitch(
      "false",
      hookLoggingConsole(enabled, rejecting),
    );

    expect(outcome.redirectStatus).toBeUndefined();
    expect(outcome.newSessionUpdates).toEqual([]);
    expect(errors).toEqual([
      "[mfa-challenge] runtime unavailable",
      "[sign-in-observer] runtime unavailable",
    ]);
  });

  it("kill switch で止めていれば、判定で runtime が使えなくても sign_in の記帳を試みる", function* () {
    const user = yield* seedUser("down-once");
    const { runtime, settled } = runtimeRunningWithBackground({ failFirstCall: true });

    yield* withKillSwitch(
      "false",
      hookLoggingConsole({ session: { token: "token-down-once" }, user }, runtime),
    );
    yield* settled;

    expect(yield* auditRowsFor(user.id, "sign_in")).toHaveLength(1);
  });
});

const UNMAPPED: PrimaryAuthRoute = {
  _tag: "Unmapped",
  path: "/callback/:id",
  providerId: "gitlab",
};

const repoReading = (readMfaVerification: MfaTotpRepo["Service"]["readMfaVerification"]) =>
  Layer.succeed(MfaTotpRepo, partial<MfaTotpRepo["Service"]>({ readMfaVerification }));
const registered = (verifiedAt: Date | null) =>
  repoReading(() => Effect.succeed(parseMfaRegistrationState({ verifiedAt })));
const unreadable = repoReading(() =>
  Effect.fail(new DbError({ cause: new Error("mfa_totp unavailable") })),
);
const noRepo = Layer.succeed(MfaTotpRepo, partial<MfaTotpRepo["Service"]>({}));

const storing = (set: TtlStore["Service"]["set"]) =>
  Layer.succeed(TtlStore, partial<TtlStore["Service"]>({ set }));
const stored = storing(() => Effect.void);
const storeDown = storing(() =>
  Effect.fail(new TtlStoreError({ cause: new Error("challenge store down") })),
);
const noStore = Layer.succeed(TtlStore, partial<TtlStore["Service"]>({}));

const sentryDying = (method: "captureException" | "captureMessage") =>
  Layer.effectDiscard(
    Effect.acquireRelease(
      Effect.sync(() =>
        spyOn(Sentry, method).mockImplementation(() => {
          throw new Error("sentry down");
        }),
      ),
      (spy) => Effect.sync(() => spy.mockRestore()),
    ),
  );

type Decision = {
  readonly route?: PrimaryAuthRoute;
  readonly killSwitch?: string;
  readonly repo?: Layer.Layer<MfaTotpRepo>;
  readonly ttl?: Layer.Layer<TtlStore>;
  readonly deletion?: Effect.Effect<void, AuthApiError>;
  readonly sentry?: Layer.Layer<never>;
};

const decide = ({ route, killSwitch, repo, ttl, deletion, sentry: broken }: Decision) => {
  const deleted: string[] = [];
  const authApi = authApiWith(() => ({
    secret: Effect.succeed("test-secret"),
    deleteSession: (token) =>
      Effect.sync(() => deleted.push(token)).pipe(Effect.andThen(deletion ?? Effect.void)),
  }));
  return enforceChallenge({
    userId: "user-unit",
    sessionToken: "token-unit",
    route: route ?? { _tag: "Mapped", method: "github" },
    location: CONSUMER_CALLBACK,
    killSwitch: parseMfaChallengeSwitch(killSwitch),
  }).pipe(
    Effect.provide(Layer.mergeAll(repo ?? registered(new Date()), ttl ?? stored, authApi)),
    broken ? Effect.provide(broken) : (decided) => decided,
    Effect.exit,
    Effect.map((exit) => ({ exit, deleted })),
  );
};

const PASS = Exit.succeed({ _tag: "Pass" });
const CHALLENGE = Exit.succeed({
  _tag: "Challenge",
  cookie: expect.objectContaining({
    name: "__Host-mfa_login_challenge",
    value: expect.stringMatching(/.+/),
  }),
});
const refused = (reason: string) => Exit.succeed({ _tag: "Refuse", reason });

const DECISIONS: ReadonlyArray<
  readonly [string, Decision, unknown, sessionDeleted: boolean, reports: number]
> = [
  ["MFA が有効なら cookie つきの Challenge", {}, CHALLENGE, true, 0],
  ["MFA が未有効なら何も書かず Pass", { repo: registered(null), ttl: noStore }, PASS, false, 0],
  [
    "対応表に無い経路でも MFA が未有効なら Pass",
    { route: UNMAPPED, repo: registered(null), ttl: noStore },
    PASS,
    false,
    0,
  ],
  [
    "対応表に無い経路は、チャレンジを保存せず Refuse (UnmappedRoute)",
    { route: UNMAPPED, ttl: noStore },
    refused("UnmappedRoute"),
    true,
    1,
  ],
  ["MFA の読み取りに失敗したら必要と見なして Challenge", { repo: unreadable }, CHALLENGE, true, 1],
  [
    "チャレンジの保存に失敗したら Refuse (IssueFailed)",
    { ttl: storeDown },
    refused("IssueFailed"),
    true,
    1,
  ],
  [
    "session の破棄に失敗しても、発行した cookie を持つ Challenge",
    { deletion: Effect.fail(new AuthApiError({ cause: new Error("session store down") })) },
    CHALLENGE,
    true,
    1,
  ],
  [
    "Sentry が壊れていても、対応表に無い経路は Refuse (UnmappedRoute)",
    { route: UNMAPPED, ttl: noStore, sentry: sentryDying("captureException") },
    refused("UnmappedRoute"),
    true,
    0,
  ],
  [
    "kill switch が止めていれば、読みも書きもせず Pass",
    { killSwitch: "false", repo: noRepo, ttl: noStore },
    PASS,
    false,
    0,
  ],
  [
    "Sentry が壊れていても、kill switch が止めていれば Pass",
    { killSwitch: "false", sentry: sentryDying("captureMessage") },
    PASS,
    false,
    0,
  ],
];

const _programNeverFails: [Effect.Error<ReturnType<typeof enforceChallenge>>] extends [never]
  ? true
  : never = true;

describe("enforceChallenge の決定と、session の破棄と通報", () => {
  it.each(DECISIONS)("%s", function* ([, decision, expected, sessionDeleted, reports]) {
    const { exit, deleted } = yield* atClock(nextKillSwitchReportWindow(), decide(decision));

    expect(exit).toEqual<unknown>(expected);
    expect(deleted).toEqual(sessionDeleted ? ["token-unit"] : []);
    expectReportedExceptions(reports);
  });

  it("kill switch の通報は、止めている時と読めない時で別々に数え、間隔が経つまで繰り返さず、ちょうど間隔でまた鳴る", function* () {
    const start = nextKillSwitchReportWindow();
    const reportsAt = (killSwitch: string, offset: number) =>
      atClock(start + offset, decide({ killSwitch, repo: registered(null) })).pipe(
        Effect.map(() => sentry.messages.map(({ message }) => message)),
      );

    expect(yield* reportsAt("fasle", 0)).toEqual([UNREADABLE_REPORT]);
    const both = [UNREADABLE_REPORT, STOPPED_REPORT];
    expect(yield* reportsAt("false", 0)).toEqual(both);
    expect(yield* reportsAt("false", KILL_SWITCH_REPORT_INTERVAL_MS - 1)).toEqual(both);
    expect(yield* reportsAt("false", KILL_SWITCH_REPORT_INTERVAL_MS)).toEqual([
      ...both,
      STOPPED_REPORT,
    ]);
    expect(sentry.messages.map(({ context }) => context)).toEqual([WARNING, WARNING, WARNING]);
  });
});
