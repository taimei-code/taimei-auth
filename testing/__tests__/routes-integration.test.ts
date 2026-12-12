import { describe, expect, test } from "bun:test";
import { UnknownRecord } from "../../src/__tests__/config-invariant-helpers";
import { CLIENT_IP_HEADER } from "../../src/client-ip";
import { requestApp, responseJson } from "../../src/handlers/__tests__/helpers";
import { createSessionFor } from "../../src/__tests__/session-helpers";
import { Effect, Schema } from "effect";
import { startBunServer } from "../bun-server";
import { fakeFlagship } from "../feature-flags";
import { dbTest } from "../../src/__tests__/live-runner";
import { TestDb } from "../../src/__tests__/test-db";
import { testKvStore, testTtlStore } from "../../src/__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, type AttemptBudget, attemptBudgetKey } from "../../src/attempt-budget";

const { app } = startBunServer({
  ttlStore: testTtlStore,
  featureFlags: fakeFlagship().layer,
  proxyTrust: { _tag: "Direct" },
});

const CurrentSession = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });

const P = "enum-test-";
const { run } = dbTest(P);
const request = (url: string, init?: RequestInit) => requestApp(app, url, init);

describe("Hono /api/auth/* route registration (Hono v4 の /** は入れ子の path に一致しないので /* で登録する)", () => {
  test("GET /api/auth/ok returns 200 (Better Auth health endpoint reachable)", () =>
    run(
      Effect.gen(function* () {
        const res = yield* request("http://localhost/api/auth/ok");
        expect(res.status).toBe(200);
      }),
    ));

  test("POST /api/auth/sign-in/magic-link is registered (not 404)", () =>
    run(
      Effect.gen(function* () {
        const res = yield* request("http://localhost/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "regression-test@example.com" }),
        });
        expect(res.status).not.toBe(404);
      }),
    ));

  test("GET /api/auth/get-session is registered (not 404)", () =>
    run(
      Effect.gen(function* () {
        const res = yield* request("http://localhost/api/auth/get-session");
        expect(res.status).not.toBe(404);
      }),
    ));
});

describe("本番以外でも Magic Link の試行枠は本番と同じ", () => {
  test("同じ IP から 60 秒に 6 回送ると、6 回目は 429", () =>
    run(
      Effect.gen(function* () {
        const ip = `2001:db8::${crypto.randomUUID().slice(0, 4)}`;
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) {
          const res = yield* request("http://localhost/api/auth/sign-in/magic-link", {
            method: "POST",
            headers: { "content-type": "application/json", [CLIENT_IP_HEADER]: ip },
            body: JSON.stringify({ email: `regression-rate-${i}@example.com` }),
          });
          statuses.push(res.status);
        }

        expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
      }),
    ));
});

describe("MFA チャレンジ状態取得の rate limit 登録 (ADR-0013)", () => {
  const windowCount = (budget: AttemptBudget<"allow">, ip: string) =>
    Effect.sync(() => Number(testKvStore.get(attemptBudgetKey(budget, ip)) ?? 0));

  const isolatedClientIp = (): string =>
    `203.0.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;

  test("状態取得が IP 軸の枠を消費する", () =>
    run(
      Effect.gen(function* () {
        const ip = isolatedClientIp();

        const res = yield* request("http://localhost/api/mfa/challenge", {
          headers: { [CLIENT_IP_HEADER]: ip },
        });

        expect(res.status).toBe(200);
        expect(yield* windowCount(ATTEMPT_BUDGETS.mfaChallengeStatePerIp, ip)).toBe(1);
      }),
    ));

  test("状態取得は verify の枠を消費しない", () =>
    run(
      Effect.gen(function* () {
        const ip = isolatedClientIp();

        for (let i = 0; i < 3; i++) {
          yield* request("http://localhost/api/mfa/challenge", {
            headers: { [CLIENT_IP_HEADER]: ip },
          });
        }

        expect(yield* windowCount(ATTEMPT_BUDGETS.mfaChallengeStatePerIp, ip)).toBe(3);
        expect(yield* windowCount(ATTEMPT_BUDGETS.mfaChallengeVerifyPerIp, ip)).toBe(0);
      }),
    ));
});

describe("Magic Link の user enumeration 防止 (ADR-0007)", () => {
  test("未登録 email と登録済 email で status と body 形状が一致する", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        yield* db.cleanup();
        yield* db.seedUser("registered", { name: "Enum Registered" });

        const send = (email: string) =>
          request("http://localhost/api/auth/sign-in/magic-link", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email }),
          });

        const registered = yield* send(`${P}registered@example.com`);
        const unregistered = yield* send(`${P}unregistered@example.com`);

        expect(registered.status).toBe(unregistered.status);
        const registeredBody = yield* responseJson(registered, UnknownRecord);
        const unregisteredBody = yield* responseJson(unregistered, UnknownRecord);
        expect(Object.keys(registeredBody).sort()).toEqual(Object.keys(unregisteredBody).sort());
        expect(registeredBody).toEqual(unregisteredBody);

        yield* db.cleanup();
      }),
    ));
});

describe("better-auth の退会 endpoint", () => {
  test("有効な session でも POST /api/auth/delete-user は 404 で、user は残る", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        yield* db.cleanup();
        const user = yield* db.seedUser("ba-delete");
        const { headers: session } = yield* createSessionFor(user.id);
        const current = yield* request("http://localhost/api/auth/get-session", {
          headers: session,
        });
        expect((yield* responseJson(current, CurrentSession)).user.id).toBe(user.id);

        const res = yield* request("http://localhost/api/auth/delete-user", {
          method: "POST",
          headers: new Headers([
            ...session,
            ["content-type", "application/json"],
            ["origin", "http://localhost"],
          ]),
          body: "{}",
        });

        expect(res.status).toBe(404);
        expect(yield* db.readUser(user.id)).toBeDefined();
        yield* db.cleanup();
      }),
    ));
});

describe("Bun の server の SPA の fallback は、worker の single-page-application と同じく、どの GET にも掛かる", () => {
  test("/auth と /account 以外の SPA の path も、/auth の下の path と同じ応答の種類になる", async () => {
    const [underAuth, elsewhere] = await Promise.all([
      app.request("http://localhost/auth/somewhere"),
      app.request("http://localhost/somewhere-new"),
    ]);

    expect([elsewhere.status, elsewhere.headers.get("content-type")]).toEqual([
      underAuth.status,
      underAuth.headers.get("content-type"),
    ]);
  });
});
