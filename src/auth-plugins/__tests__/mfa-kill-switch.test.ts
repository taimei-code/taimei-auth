import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { auth } from "../../auth";
import { cleanupIssuedChallenges, enableMfaFor } from "../../mfa/__tests__/helpers";
import { browserCookieHeaders } from "../../__tests__/session-helpers";
import { attemptsKey, challengeKey, peekLoginChallenge } from "../../mfa/totp/login-challenge";
import { type AppRuntime, getRuntime } from "../../runtime";
import { auditRowsFor, dbTest, partial, withSpy } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { nextKillSwitchReportWindow } from "../../__tests__/kill-switch-report-window";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { KILL_SWITCH_REPORT_INTERVAL_MS } from "../mfa-challenge";
import { primaryAuth } from "../primary-auth";

const { run } = dbTest("mfa-kill-switch-");
const sentry = recordSentry();

const CHALLENGE_PAGE_PATH = "/auth/mfa";
const CONSUMER_CALLBACK = "https://app.example.com/dashboard";
const AUTH_ORIGIN = "http://localhost:3100";
const CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT = 1;
const STOPPED_MESSAGE = "mfa: challenge enforcement disabled by kill switch";

const killSwitchReports = () =>
  sentry.messages.filter((capture) => capture.context?.tags?.component === "mfa-challenge");

const withKillSwitchValue = <A, E, R>(raw: string | undefined, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = process.env.MFA_CHALLENGE_ENABLED;
      if (raw === undefined) delete process.env.MFA_CHALLENGE_ENABLED;
      else process.env.MFA_CHALLENGE_ENABLED = raw;
      return original;
    }),
    () => body,
    (original) =>
      Effect.sync(() => {
        if (original === undefined) delete process.env.MFA_CHALLENGE_ENABLED;
        else process.env.MFA_CHALLENGE_ENABLED = original;
      }),
  );

const atClock = <A, E, R>(at: number, body: Effect.Effect<A, E, R>) =>
  withSpy(
    () => spyOn(Date, "now").mockReturnValue(at),
    () => body,
  );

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
        params: { id: "github" },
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

const mfaEnabledUser = (label: string) =>
  Effect.gen(function* () {
    const user = yield* (yield* TestDb).seedUser(label);
    const enabled = yield* enableMfaFor(user);
    return { user, session: enabled.session };
  });

const hookWithRuntimeDown = (session: { token: string }, user: { id: string }) =>
  withSpy(
    () => spyOn(console, "error").mockImplementation(() => {}),
    () =>
      runPrimaryAuthHook(
        session,
        user,
        partial<AppRuntime>({ runPromise: () => Promise.reject(new Error("runtime down")) }),
      ),
  );

const expectMovedToChallengePage = (outcome: {
  redirectStatus: number | undefined;
  redirectedTo: string | null;
  newSessionUpdates: unknown[];
}) => {
  expect(outcome.redirectStatus).toBe(302);
  expect(new URL(outcome.redirectedTo as string).pathname).toBe(CHALLENGE_PAGE_PATH);
  expect(outcome.newSessionUpdates).toEqual([null]);
};

const ENFORCED_VALUES = [
  ["未設定", undefined],
  ["空文字", ""],
  ["true", "true"],
] as const;

const UNREADABLE_VALUES = [
  ["大文字の FALSE", "FALSE"],
  ["綴り違いの fasle", "fasle"],
  ["前に空白のある ' false'", " false"],
  ["0", "0"],
] as const;

describe("MFA の kill switch の設定値の読み方", () => {
  beforeEach(() => cleanupAll().then(() => sentry.reset()));
  afterAll(() => cleanupAll());

  test.each(
    ENFORCED_VALUES,
  )("MFA_CHALLENGE_ENABLED が %s なら、MFA を有効にした user の一次認証は /auth/mfa へ進み、kill switch の通報は出ない", (_, raw) =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser(`ks-enforced-${raw ?? "unset"}`);
        const outcome = yield* withKillSwitchValue(
          raw,
          atClock(nextKillSwitchReportWindow(), runPrimaryAuthHook(session, user)),
        );

        expectMovedToChallengePage(outcome);
        expect(killSwitchReports()).toEqual([]);
      }),
    ));

  test("MFA_CHALLENGE_ENABLED=false なら、MFA を有効にした user も session が確立する", () =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser("ks-stopped");
        const outcome = yield* withKillSwitchValue(
          "false",
          atClock(CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT, runPrimaryAuthHook(session, user)),
        );

        expect(outcome.redirectStatus).toBeUndefined();
        expect(outcome.newSessionUpdates).toEqual([]);
      }),
    ));

  test.each(
    UNREADABLE_VALUES,
  )("MFA_CHALLENGE_ENABLED が %s なら、MFA を有効にした user の一次認証は /auth/mfa へ進む", (_, raw) =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser(`ks-unreadable-${raw.trim()}`);
        const outcome = yield* withKillSwitchValue(
          raw,
          atClock(nextKillSwitchReportWindow(), runPrimaryAuthHook(session, user)),
        );

        expectMovedToChallengePage(outcome);
        expect((yield* auditRowsFor(user.id, "sign_in")).length).toBe(0);
      }),
    ));

  test.each(
    UNREADABLE_VALUES,
  )("MFA_CHALLENGE_ENABLED が %s なら、MFA_CHALLENGE_ENABLED を名指しした warning を 1 件通報し、値は含めず、止めている時の文言とは別である", (_, raw) =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser(`ks-report-${raw.trim()}`);
        yield* withKillSwitchValue(
          raw,
          atClock(nextKillSwitchReportWindow(), runPrimaryAuthHook(session, user)),
        );

        expect(killSwitchReports().length).toBe(1);
        const [report] = killSwitchReports();
        expect(report?.message).toContain("MFA_CHALLENGE_ENABLED");
        expect(report?.message).not.toBe(STOPPED_MESSAGE);
        expect(report?.message).not.toContain(raw);
        expect(report?.context?.level).toBe("warning");
        expect(report?.context?.tags).toEqual({ component: "mfa-challenge" });
      }),
    ));

  test("読めない値の通報は、再通知の間隔ごとに 1 回で、間隔の手前では出ず、ちょうど間隔で出る", () =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser("ks-interval");
        const start = nextKillSwitchReportWindow();
        const reportsAt = (offset: number) =>
          withKillSwitchValue(
            "fasle",
            atClock(start + offset, runPrimaryAuthHook(session, user)),
          ).pipe(Effect.map(() => killSwitchReports().length));

        expect(yield* reportsAt(0)).toBe(1);
        expect(yield* reportsAt(KILL_SWITCH_REPORT_INTERVAL_MS - 1)).toBe(1);
        expect(yield* reportsAt(KILL_SWITCH_REPORT_INTERVAL_MS)).toBe(2);
      }),
    ));

  test("runtime が使えず MFA_CHALLENGE_ENABLED が読めない値なら、session を落として /auth/mfa へ進む", () =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser("ks-unreadable-down");
        const outcome = yield* withKillSwitchValue(
          "fasle",
          atClock(CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT, hookWithRuntimeDown(session, user)),
        );

        expectMovedToChallengePage(outcome);
      }),
    ));

  test("runtime が使えなくても MFA_CHALLENGE_ENABLED=false なら素通しで、session を落とさない", () =>
    run(
      Effect.gen(function* () {
        const { user, session } = yield* mfaEnabledUser("ks-stopped-down");
        const outcome = yield* withKillSwitchValue(
          "false",
          atClock(CLOCK_BEFORE_ANY_KILL_SWITCH_REPORT, hookWithRuntimeDown(session, user)),
        );

        expect(outcome.redirectStatus).toBeUndefined();
        expect(outcome.newSessionUpdates).toEqual([]);
      }),
    ));
});
