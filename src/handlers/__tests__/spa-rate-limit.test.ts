import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { Hono } from "hono";
import { envForEachTest } from "../../__tests__/live-runner";
import { dbSuite, jsonPost } from "../../__tests__/scenario";
import { createSessionCookieNotationsFor } from "../../__tests__/session-helpers";
import { buildTestApp } from "../../__tests__/test-app";
import { seedUser } from "../../__tests__/test-db";
import { testKvStore, testTtlStore } from "../../__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, attemptBudgetKey } from "../../attempt-budget";
import { CLIENT_IP_HEADER } from "../../client-ip";
import { signedIn as signedInLayer } from "../../membership/__tests__/test-layers";
import { ttlStoreLayer } from "../../ttl-store-service";
import { buildAppWith, freshSessionCookie, liveApp } from "./helpers";

envForEachTest({ APP_ENV: "production" });

const uniqueIp = () =>
  `2001:db8::${crypto.randomUUID().slice(0, 4)}:${crypto.randomUUID().slice(0, 4)}`;

const verifyFrom = (app: Hono, ip: string) =>
  app.request(
    "/api/mfa/challenge/verify",
    jsonPost({ code: "000000", kind: "totp" }, { [CLIENT_IP_HEADER]: ip }),
  );

const stateFrom = (app: Hono, ip: string) =>
  app.request("/api/mfa/challenge", { headers: { [CLIENT_IP_HEADER]: ip } });

const sendTimes = async <T>(n: number, send: (i: number) => T | Promise<T>) => {
  const results: T[] = [];
  for (let i = 0; i < n; i++) results.push(await send(i));
  return results;
};

describe("MFA チャレンジの IP ごとの試行枠 (別アカウントへの総当たりを止める)", () => {
  test.each([
    ["verify", 10, ATTEMPT_BUDGETS.mfaChallengeVerifyPerIp, verifyFrom],
    ["状態の読み出し", 30, ATTEMPT_BUDGETS.mfaChallengeStatePerIp, stateFrom],
  ] as const)(
    "%s は 60 秒で %i 回まで通して IP の key に数え、次は Retry-After の無い 429 RateLimited",
    async (_, limit, budget, send) => {
      const app = buildTestApp();
      const ip = uniqueIp();

      const passed = await sendTimes(limit, () => send(app, ip));
      const counted = testKvStore.get(attemptBudgetKey(budget, ip));
      const over = await send(app, ip);

      expect(passed.map((res) => res.status)).not.toContain(429);
      expect(counted).toBe(String(limit));
      expect([over.status, await over.json<unknown>(), over.headers.get("retry-after")]).toEqual([
        429,
        { _tag: "RateLimited" },
        null,
      ]);
    },
  );

  test("TTL store で数えられない時は通す (fail-open)", async () => {
    const failing = ttlStoreLayer({
      ...testTtlStore,
      incrementRateWindow: () => Promise.reject(new Error("ttl store down")),
    });
    expect((await verifyFrom(buildAppWith(failing), uniqueIp())).status).toBe(401);
  });
});

describe("MFA の状態変更の試行枠 (session ごとに 60 秒で 10 回、enroll・activate・disable で共有)", () => {
  const { it } = dbSuite("spa-budget-");

  const post = async (app: Hono, cookie: string, path: string, body: unknown) =>
    app.request(path, jsonPost(body, { cookie, "sec-fetch-site": "same-origin" }));
  const disable = (app: Hono, cookie: string) =>
    post(app, cookie, "/api/account/mfa/disable", { code: "000000", kind: "totp" });

  it("3 つを合わせて 10 回まで通し、11 回目は 429 RateLimited にし、別の session は通す", function* () {
    const user = yield* seedUser("budget");
    const app = buildAppWith(signedInLayer(user.id, user.email));
    const { cookie } = freshSessionCookie();
    const sends = [
      () => post(app, cookie, "/api/account/mfa/enroll", {}),
      () => post(app, cookie, "/api/account/mfa/activate", { code: "000000", enrollment_id: "e" }),
      () => disable(app, cookie),
    ];

    const passed = yield* Effect.promise(() => sendTimes(10, (i) => sends[i % sends.length]!()));
    const over = yield* Effect.promise(() => disable(app, cookie));
    const other = yield* Effect.promise(() => disable(app, freshSessionCookie().cookie));

    expect(passed.map((res) => res.status).filter((s) => s === 429 || s >= 500)).toEqual([]);
    expect([over.status, yield* Effect.promise(() => over.json())]).toEqual([
      429,
      { _tag: "RateLimited" },
    ]);
    expect(other.status).not.toBe(429);
  });

  it.each([
    ["percent-encode した", "percentEncoded"],
    ["前後を引用符で囲んだ", "quoted"],
  ] as const)(
    "同じ session の cookie を、そのままの値と%s値で交互に送っても、合わせて 11 回目からは表記によらず 429 になる",
    function* ([, notation]) {
      const user = yield* seedUser("budget");
      const app = liveApp();
      const notations = yield* createSessionCookieNotationsFor(user.id);
      const cookies = [notations.plain, notations[notation]] as const;

      const statuses = yield* Effect.promise(() =>
        sendTimes(12, async (i) => (await disable(app, cookies[i % 2]!)).status),
      );

      expect(statuses.slice(0, 10)).not.toContain(429);
      expect(statuses.slice(10)).toEqual([429, 429]);
    },
  );
});
