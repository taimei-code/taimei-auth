import { beforeEach, describe, expect, test } from "bun:test";
import { Effect, Layer, Record, Result } from "effect";
import { Hono } from "hono";
import {
  ATTEMPT_BUDGETS,
  AttemptBudgetExhausted,
  AttemptBudgetUnavailable,
  attemptBudgetKey,
  spendAttemptBudgetFailClosed,
  spendAttemptBudgetFailOpen,
  type WhenUncountable,
} from "../attempt-budget";
import { CLIENT_IP_HEADER } from "../client-ip";
import { attemptBudgetMiddleware } from "../handlers/attempt-budget-hono";
import { MemoryKvStore } from "../kv-store.memory";
import { memoryBackend } from "../ttl-store";
import { type TtlStore, ttlStoreLayer } from "../ttl-store-service";
import { jsonPost } from "./scenario";
import { recordSentry } from "./sentry-recorder";
import { buildTestApp } from "./test-app";
import { failingTtlStoreLayer, ttlStoreReturning } from "./test-layers";
import { testKvStore } from "./test-ttl-store";
import { elapseFrozenClock, freezeClockInEachTest } from "./ttl-store-rules";

const perMinuteOfRoute = (limit: number, key: string) =>
  ({
    limit,
    windowSeconds: 60,
    windowFrom: "firstAttempt",
    key,
    whenUncountable: "allow",
    component: "rate-limit",
  }) as const;

test("試行枠ごとの上限・窓・窓の起点・key・数えられない時の扱いは変わらない (key が変わると deploy で計数が消える)", () => {
  expect(
    Record.map(ATTEMPT_BUDGETS, (budget) => ({
      limit: budget.maxAttempts(),
      windowSeconds: budget.windowSeconds,
      windowFrom: budget.windowFrom,
      key: String(attemptBudgetKey(budget, "s")),
      whenUncountable: budget.whenUncountable,
      component: budget.component,
    })),
  ).toEqual({
    magicLinkPerIp: perMinuteOfRoute(5, "rate-limit:magic-link:ip:s"),
    magicLinkPerEmail: perMinuteOfRoute(3, "rate-limit:magic-link:email:s"),
    canaryTokenPerIp: perMinuteOfRoute(10, "rate-limit:canary:ip:s"),
    mfaChallengeVerifyPerIp: perMinuteOfRoute(10, "rate-limit:mfa-challenge:ip:s"),
    mfaChallengeStatePerIp: perMinuteOfRoute(30, "rate-limit:mfa-challenge-status:ip:s"),
    mfaChangePerSession: perMinuteOfRoute(10, "rate-limit:mfa-attempt:s"),
    passkeyChangePerSession: perMinuteOfRoute(10, "rate-limit:passkey-management:s"),
    passkeySignInPerIp: perMinuteOfRoute(10, "rate-limit:passkey-sign-in:ip:s"),
    clientReportPerIp: perMinuteOfRoute(10, "rate-limit:client-report:ip:s"),
    invitationsPerCompanyHour: {
      limit: 50,
      windowSeconds: 3600,
      windowFrom: "firstAttempt",
      key: "invitation_rate:s",
      whenUncountable: "allow",
      component: "invitation-rate-limit",
    },
    invitationsPerUserHour: {
      limit: 50,
      windowSeconds: 3600,
      windowFrom: "firstAttempt",
      key: "invitation_rate_of_user:s",
      whenUncountable: "allow",
      component: "invitation-rate-limit-of-user",
    },
    mfaDisablePerUser: {
      limit: 5,
      windowSeconds: 900,
      windowFrom: "lastAttempt",
      key: "mfa:disable-attempts:s",
      whenUncountable: "deny",
      component: "mfa-disable-attempt-budget",
    },
    mfaLoginPerUser: {
      limit: 50,
      windowSeconds: 86_400,
      windowFrom: "firstAttempt",
      key: "mfa:login-attempts-of-user:s",
      whenUncountable: "deny",
      component: "mfa-login-attempt-budget",
    },
    mfaLoginChallenge: {
      limit: 5,
      windowSeconds: 600,
      windowFrom: "lastAttempt",
      key: "mfa:login-challenge-attempts:s",
      whenUncountable: "deny",
      component: "mfa-login-challenge",
    },
  });
});

const budgetOf = <Policy extends WhenUncountable>(whenUncountable: Policy, limit = 5) => ({
  keyPrefix: ATTEMPT_BUDGETS.canaryTokenPerIp.keyPrefix,
  windowSeconds: 60,
  windowFrom: "firstAttempt" as const,
  maxAttempts: () => limit,
  whenUncountable,
  component: "c",
});

const resultOf = (
  program: Effect.Effect<unknown, AttemptBudgetExhausted | AttemptBudgetUnavailable, TtlStore>,
  ttlStore: Layer.Layer<TtlStore>,
) => Effect.runPromise(Effect.result(program).pipe(Effect.provide(ttlStore)));

const spendDenying = spendAttemptBudgetFailClosed(budgetOf("deny"), "s");
const spendAllowing = spendAttemptBudgetFailOpen(budgetOf("allow"), "s");

describe.each([
  [
    "spendAttemptBudgetFailClosed",
    spendDenying,
    Result.fail(new AttemptBudgetUnavailable()),
    Result.succeed({ attemptsLeft: 0 }),
  ],
  [
    "spendAttemptBudgetFailOpen",
    spendAllowing,
    Result.succeed(undefined),
    Result.succeed(undefined),
  ],
] as const)("%s", (_, spend, whenUncountable, whenAtLimit) => {
  const sentry = recordSentry();

  test("TTL store が TtlStoreError で失敗する時は、fail-closed なら拒否し fail-open なら通して、Sentry に component 付き warning を 1 回記録する", async () => {
    expect(await resultOf(spend, failingTtlStoreLayer)).toEqual(whenUncountable);
    expect(sentry.warnings().map(([, context]) => context?.tags?.component)).toEqual(["c"]);
  });

  test("count が上限ちょうどなら通す", async () => {
    expect(await resultOf(spend, ttlStoreReturning({ count: 5 }))).toEqual(whenAtLimit);
  });

  test("count が上限を 1 超えたら AttemptBudgetExhausted", async () => {
    expect(await resultOf(spend, ttlStoreReturning({ count: 6 }))).toEqual(
      Result.fail(new AttemptBudgetExhausted()),
    );
  });
});

test("fail-closed 版は上限未満なら残りの試行回数を返す", async () => {
  expect(await resultOf(spendDenying, ttlStoreReturning({ count: 3 }))).toEqual(
    Result.succeed({ attemptsLeft: 2 }),
  );
});

test("Magic Link は、IP と宛先の大文字と小文字を変えながら送っても、同じ宛先へは合わせて 3 通までで、4 通目は 429", async () => {
  const app = buildTestApp();
  const name = `budget${crypto.randomUUID().slice(0, 8)}`;
  const spellings = [name, name.toUpperCase(), `B${name.slice(1)}`, `BU${name.slice(2)}`];

  const statuses: number[] = [];
  for (const [index, spelling] of spellings.entries()) {
    const response = await app.request(
      "/api/auth/sign-in/magic-link",
      jsonPost(
        { email: `${spelling}@example.com` },
        { [CLIENT_IP_HEADER]: `198.51.100.${index + 1}` },
      ),
    );
    statuses.push(response.status);
  }

  expect(statuses).toEqual([200, 200, 200, 429]);
});

describe("枠が決めた窓の起点で数える", () => {
  freezeClockInEachTest();

  test.each([
    ["送信の枠は、待つ間に試しても窓が過ぎれば使える", ATTEMPT_BUDGETS.magicLinkPerIp, true],
    ["総当たりを止める枠は、待つ間に試すと使えないまま", ATTEMPT_BUDGETS.mfaDisablePerUser, false],
  ] as const)("%s", async (_, budget, isUsable) => {
    const store = ttlStoreLayer(memoryBackend(new MemoryKvStore()));
    const attempt = () =>
      resultOf(spendAttemptBudgetFailClosed({ ...budget, whenUncountable: "deny" }, "s"), store);
    for (let used = 0; used < budget.maxAttempts(); used++) await attempt();
    await elapseFrozenClock(budget.windowSeconds * 0.6);
    expect(Result.isFailure(await attempt())).toBe(true);

    await elapseFrozenClock(budget.windowSeconds * 0.6);

    expect(Result.isSuccess(await attempt())).toBe(isUsable);
  });
});

describe("attemptBudgetMiddleware", () => {
  beforeEach(() => {
    for (const key of testKvStore.keys("rate-limit:canary:ip:")) testKvStore.delete(key);
  });

  const appOf = (subject: string, limit: number) => {
    const app = new Hono();
    app.use(
      "*",
      attemptBudgetMiddleware(budgetOf("allow", limit), () => subject),
    );
    app.get("/", (c) => c.json({ ok: true }));
    return app;
  };

  test("上限の回数までは通し、次の要求は Retry-After の無い 429 の RateLimited にする", async () => {
    const app = appOf("fixed", 2);
    const statuses = [(await app.request("/")).status, (await app.request("/")).status];
    const over = await app.request("/");

    expect([...statuses, over.status, over.headers.get("retry-after")]).toEqual([
      200,
      200,
      429,
      null,
    ]);
    expect(await over.json<unknown>()).toEqual({ _tag: "RateLimited" });
  });

  test("異なる subject は独立 (A の計数は B に影響しない)", async () => {
    const [appA, appB] = [appOf("A", 1), appOf("B", 1)];
    const statuses = [];
    for (const app of [appA, appA, appB]) statuses.push((await app.request("/")).status);

    expect(statuses).toEqual([200, 429, 200]);
  });
});

const _passesWhenUncountable = () =>
  // @ts-expect-error 数えられない時に拒否する試行枠を、通す関数に渡せない
  spendAttemptBudgetFailOpen(ATTEMPT_BUDGETS.mfaDisablePerUser, "user-1");

const _deniesWhenUncountable = () =>
  // @ts-expect-error 数えられない時に通す試行枠を、拒否する関数に渡せない
  spendAttemptBudgetFailClosed(ATTEMPT_BUDGETS.magicLinkPerIp, "203.0.113.1");
