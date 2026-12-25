import { describe, expect, test } from "bun:test";
import { UnknownRecord } from "../../src/__tests__/config-invariant-helpers";
import { requestApp, responseJson } from "../../src/handlers/__tests__/helpers";
import { createSessionFor } from "../../src/__tests__/session-helpers";
import { Schema } from "effect";
import { startBunServer } from "../bun-server";
import { fakeFlagship } from "../feature-flags";
import { dbSuite, jsonPost } from "../../src/__tests__/scenario";
import { TestDb } from "../../src/__tests__/test-db";
import { testKvStore, testTtlStore } from "../../src/__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, type AttemptBudget, attemptBudgetKey } from "../../src/attempt-budget";

const { app } = startBunServer({
  ttlStore: testTtlStore,
  featureFlags: fakeFlagship().layer,
  proxyTrust: { _tag: "BehindProxy", hops: 1 },
});

const CurrentSession = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });

const P = "enum-test-";
const { it } = dbSuite(P);
const request = (url: string, init?: RequestInit) => requestApp(app, url, init);

describe("本番以外でも Magic Link の試行枠は本番と同じ", () => {
  it("同じ IP から 60 秒に 6 回送ると、6 回目は 429", function* () {
    const ip = `2001:db8::${crypto.randomUUID().slice(0, 4)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = yield* request(
        "http://localhost/api/auth/sign-in/magic-link",
        jsonPost({ email: `regression-rate-${i}@example.com` }, { "x-forwarded-for": ip }),
      );
      statuses.push(res.status);
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

describe("MFA チャレンジ状態取得の rate limit 登録 (ADR-0016)", () => {
  const windowCount = (budget: AttemptBudget<"allow">, ip: string) =>
    Number(testKvStore.get(attemptBudgetKey(budget, ip)) ?? 0);

  it("状態取得は IP 軸の状態取得の枠だけを 1 回ずつ消費し、verify の枠は消費しない", function* () {
    const ip = `203.0.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;

    for (let i = 0; i < 3; i++) {
      const res = yield* request("http://localhost/api/mfa/challenge", {
        headers: { "x-forwarded-for": ip },
      });
      expect(res.status).toBe(200);
    }

    expect(windowCount(ATTEMPT_BUDGETS.mfaChallengeStatePerIp, ip)).toBe(3);
    expect(windowCount(ATTEMPT_BUDGETS.mfaChallengeVerifyPerIp, ip)).toBe(0);
  });
});

describe("Magic Link の user enumeration 防止 (ADR-0007)", () => {
  it("未登録 email と登録済 email で status と body 形状が一致する", function* () {
    const db = yield* TestDb;
    yield* db.seedUser("registered", { name: "Enum Registered" });

    const send = (email: string) =>
      request("http://localhost/api/auth/sign-in/magic-link", jsonPost({ email }));

    const registered = yield* send(`${P}registered@example.com`);
    const unregistered = yield* send(`${P}unregistered@example.com`);

    expect(registered.status).toBe(unregistered.status);
    const registeredBody = yield* responseJson(registered, UnknownRecord);
    const unregisteredBody = yield* responseJson(unregistered, UnknownRecord);
    expect(Object.keys(registeredBody).sort()).toEqual(Object.keys(unregisteredBody).sort());
    expect(registeredBody).toEqual(unregisteredBody);
  });
});

describe("better-auth の退会 endpoint", () => {
  it("有効な session でも POST /api/auth/delete-user は 404 で、user は残る", function* () {
    const db = yield* TestDb;
    const user = yield* db.seedUser("ba-delete");
    const { headers: session } = yield* createSessionFor(user.id);
    const current = yield* request("http://localhost/api/auth/get-session", {
      headers: session,
    });
    expect((yield* responseJson(current, CurrentSession)).user.id).toBe(user.id);

    const res = yield* request(
      "http://localhost/api/auth/delete-user",
      jsonPost({}, { ...Object.fromEntries(session), origin: "http://localhost" }),
    );

    expect(res.status).toBe(404);
    expect(yield* db.readUser(user.id)).toBeDefined();
  });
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
