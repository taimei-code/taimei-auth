import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { buildCompanySignupUrl } from "@taimei-code/auth-client";
import { Effect } from "effect";
import { Hono } from "hono";
import { dbTest } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { authEntryRedirect } from "../auth-entry-redirect";
import {
  provideAuthApi,
  requestApp,
  SESSION_COOKIE_HEADER,
  type StubActor,
  stubAuthApi,
} from "./helpers";

const P = "aer-test-";
const { run, cleanup } = dbTest(P);

const FIXTURE_BODY = "spa-shell-fixture";
const REDIRECT_URL = "http://auth.taimei-code.localhost:3100/account";
const VALID_QUERY = `service_name=accounts&redirect_url=${encodeURIComponent(REDIRECT_URL)}`;

const buildApp = (actor: StubActor) => {
  const app = new Hono();
  app.use("/auth/*", provideAuthApi(stubAuthApi(actor)), authEntryRedirect);
  app.get("/auth/*", (c) => c.html(FIXTURE_BODY));
  return app;
};

const request = (actor: StubActor, path: string, init?: RequestInit) =>
  requestApp(buildApp(actor), path, init);

const expectPassThrough = (res: Response) =>
  Effect.promise(async () => {
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toBe(FIXTURE_BODY);
  });

const seedAuthenticated = (suffix: string) =>
  Effect.gen(function* () {
    const db = yield* TestDb;
    const actor = yield* db.seedUser(suffix);
    const companyId = yield* db.seedCompany(suffix);
    yield* db.seedMembership(actor.id, companyId, "OWNER");
    return actor;
  });

describe("authEntryRedirect", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  describe("未認証 (session cookie 無し)", () => {
    test("有効 query の GET /auth/ は pass-through で SPA が返る", () =>
      run(
        Effect.gen(function* () {
          const res = yield* request(null, `/auth/?${VALID_QUERY}`);
          yield* expectPassThrough(res);
        }),
      ));

    test("invitation_token 付きでも未認証なら pass-through (招待メールを未ログインで開く最頻経路)", () =>
      run(
        Effect.gen(function* () {
          const res = yield* request(null, `/auth/?${VALID_QUERY}&invitation_token=inv-abc`);
          yield* expectPassThrough(res);
        }),
      ));
  });

  describe("session cookie はあるが session が無効", () => {
    test("getSession null (失効済み) は pass-through で 500 にしない", () =>
      run(
        Effect.gen(function* () {
          const res = yield* request(null, `/auth/?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          yield* expectPassThrough(res);
        }),
      ));

    test("削除済み user の session (退会の commit 後の session 削除が失敗して TTL store に残ったもの) は session が無いとみなし、redirect せず SPA を返す", () =>
      run(
        Effect.gen(function* () {
          const ghost = { id: `${P}u-ghost`, email: `${P}ghost@example.com` };
          const res = yield* request(ghost, `/auth/?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          yield* expectPassThrough(res);
        }),
      ));
  });

  describe("認証済 + membership の状態で分岐", () => {
    test("ACTIVE membership ありは redirect_url へ 302", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("m1");
          const companyId = yield* db.seedCompany("m1");
          yield* db.seedMembership(actor.id, companyId, "OWNER");
          const res = yield* request(actor, `/auth/?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          expect(res.headers.get("location")).toBe(REDIRECT_URL);
        }),
      ));

    test("membership 0 件は、SDK が組む事業所作成画面の path と query へ 302 し、sign_up_url は伝播しない", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("m0");
          const signUpUrl = "http://auth.taimei-code.localhost:3100/welcome";
          const res = yield* request(
            actor,
            `/auth/?${VALID_QUERY}&sign_up_url=${encodeURIComponent(signUpUrl)}`,
            { headers: SESSION_COOKIE_HEADER },
          );

          expect(res.status).toBe(302);
          const expected = new URL(
            buildCompanySignupUrl({
              authBaseUrl: "http://localhost",
              service: "accounts",
              returnTo: REDIRECT_URL,
            }),
          );
          expect(res.headers.get("location")).toBe(`${expected.pathname}${expected.search}`);
        }),
      ));

    test("DELETED company のみの membership (直接 seed) は /auth/signup/company へ 302", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("del");
          const companyId = yield* db.seedCompany("del");
          yield* db.seedMembership(actor.id, companyId, "OWNER");
          yield* db.markCompanyDeleted(companyId);
          const res = yield* request(actor, `/auth/?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          const location = new URL(res.headers.get("location") ?? "", "http://localhost");
          expect(location.pathname).toBe("/auth/signup/company");
        }),
      ));

    test("ACTIVE + DELETED 混在は通常どおり redirect_url へ 302", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("mix");
          const activeCompanyId = yield* db.seedCompany("mix-a");
          const deletedCompanyId = yield* db.seedCompany("mix-d");
          yield* db.seedMembership(actor.id, activeCompanyId, "OWNER");
          yield* db.seedMembership(actor.id, deletedCompanyId, "OWNER");
          yield* db.markCompanyDeleted(deletedCompanyId);
          const res = yield* request(actor, `/auth/?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          expect(res.headers.get("location")).toBe(REDIRECT_URL);
        }),
      ));
  });

  describe("認証済 + invitation_token", () => {
    const INVITATION_QUERY = `service_name=taimei&redirect_url=${encodeURIComponent("https://app.taimei-code.com/dashboard")}&invitation_token=inv-abc`;

    test("membership 判定より優先で /auth/signup/accept-invitation へ 302 し、invitation_token、service_name、redirect_url を運ぶ", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("inv");

          const res = yield* request(actor, `/auth/?${INVITATION_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          const location = new URL(res.headers.get("location") ?? "", "http://localhost");
          expect(location.pathname).toBe("/auth/signup/accept-invitation");
          expect(Object.fromEntries(location.searchParams)).toEqual({
            invitation_token: "inv-abc",
            service_name: "taimei",
            redirect_url: "https://app.taimei-code.com/dashboard",
          });
        }),
      ));

    test("所属が 0 件でも受諾画面へ 302 し、redirect_url を運ぶ", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("inv-m0");

          const res = yield* request(actor, `/auth/?${INVITATION_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          const location = new URL(res.headers.get("location") ?? "", "http://localhost");
          expect(location.pathname).toBe("/auth/signup/accept-invitation");
          expect(location.searchParams.get("redirect_url")).toBe(
            "https://app.taimei-code.com/dashboard",
          );
        }),
      ));

    test("query と fragment を含む redirect_url は、受諾画面の URL まで元のまま残る", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("inv-frag");
          const redirectUrl = "https://app.taimei-code.com/dashboard?tab=1&x=2#top";

          const res = yield* request(
            actor,
            `/auth/?service_name=taimei&redirect_url=${encodeURIComponent(redirectUrl)}&invitation_token=inv-abc`,
            { headers: SESSION_COOKIE_HEADER },
          );

          expect(res.status).toBe(302);
          const location = new URL(res.headers.get("location") ?? "", "http://localhost");
          expect(location.searchParams.get("redirect_url")).toBe(redirectUrl);
        }),
      ));

    test("redirect_url が allowlist 外なら、invitation_token があっても受諾画面へ 302 せず pass-through する", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("inv-evil");
          const res = yield* request(
            actor,
            `/auth/?service_name=taimei&redirect_url=${encodeURIComponent("https://evil.com/")}&invitation_token=inv-abc`,
            { headers: SESSION_COOKIE_HEADER },
          );
          yield* expectPassThrough(res);
        }),
      ));
  });

  describe("query 不正 (open redirect 拒否)", () => {
    test("redirect_url が allowlist 外なら認証済でも pass-through し Location に現れない", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("evil");
          const res = yield* request(
            actor,
            `/auth/?service_name=accounts&redirect_url=${encodeURIComponent("https://evil.com/")}`,
            { headers: SESSION_COOKIE_HEADER },
          );
          yield* expectPassThrough(res);
        }),
      ));

    test("service_name が未知値なら pass-through", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("unknown-svc");
          const res = yield* request(
            actor,
            `/auth/?service_name=nazo&redirect_url=${encodeURIComponent(REDIRECT_URL)}`,
            { headers: SESSION_COOKIE_HEADER },
          );
          yield* expectPassThrough(res);
        }),
      ));

    test("redirect_url 2049 文字は invalid で pass-through、2048 文字は 302 (境界の両側)", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("len");
          const build = (total: number) => {
            const base = `${REDIRECT_URL}?p=`;
            return base + "a".repeat(total - base.length);
          };

          const over = yield* request(
            actor,
            `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(build(2049))}`,
            { headers: SESSION_COOKIE_HEADER },
          );
          yield* expectPassThrough(over);

          const exact = yield* request(
            actor,
            `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(build(2048))}`,
            { headers: SESSION_COOKIE_HEADER },
          );
          expect(exact.status).toBe(302);
          expect(exact.headers.get("location")).toBe(build(2048));
        }),
      ));
  });

  describe("対象パス集合と除外パス集合", () => {
    test("GET /auth/signup も認証済 + ACTIVE membership なら redirect_url へ 302 (対象パス 2 本目)", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("signup");
          const res = yield* request(actor, `/auth/signup?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          expect(res.status).toBe(302);
          expect(res.headers.get("location")).toBe(REDIRECT_URL);
        }),
      ));

    test.each([
      ["/auth/error", "signup_already_completed 等の表示に session 有でも到達が必要"],
      ["/auth/verify-magic-link", "magic link 着地が redirect されると sign-in 完了不能になる"],
    ])("認証済でも %s は pass-through (%s)", (path) =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated(`excl${path.length}`);
          const res = yield* request(actor, `${path}?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          yield* expectPassThrough(res);
        }),
      ));

    test("認証済 + membership 0 件でも GET /auth/signup/company は pass-through (誘導先が再 redirect されずループしない)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("loop");
          const res = yield* request(actor, `/auth/signup/company?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          yield* expectPassThrough(res);
        }),
      ));

    test("GET /auth (末尾スラッシュ無し) は認証済でも pass-through (AUTH_ENTRY_PATHS 非対象。退会後遷移先 /auth の素通り保証)", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("bare");
          const res = yield* request(actor, `/auth?${VALID_QUERY}`, {
            headers: SESSION_COOKIE_HEADER,
          });
          yield* expectPassThrough(res);
        }),
      ));
  });

  describe("query の各項目の検査 (検査に通らない query では redirect しない)", () => {
    const passesThrough = (suffix: string, query: string) =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated(suffix);
          const res = yield* request(actor, `/auth/?${query}`, { headers: SESSION_COOKIE_HEADER });
          yield* expectPassThrough(res);
        }),
      );
    const longSignUpUrl = (total: number) => {
      const base = `${REDIRECT_URL}?p=`;
      return base + "a".repeat(total - base.length);
    };

    test("sign_up_url が allowlist 外なら認証済でも pass-through", () =>
      passesThrough(
        "signup-evil",
        `${VALID_QUERY}&sign_up_url=${encodeURIComponent("https://evil.com/")}`,
      ));

    test("sign_up_url が 2049 文字なら認証済でも pass-through", () =>
      passesThrough(
        "signup-len",
        `${VALID_QUERY}&sign_up_url=${encodeURIComponent(longSignUpUrl(2049))}`,
      ));

    test("redirect_url が空なら認証済でも pass-through", () =>
      passesThrough("empty-redirect", "service_name=accounts&redirect_url="));

    test("invitation_token が 257 文字なら認証済でも pass-through", () =>
      passesThrough("inv-len", `${VALID_QUERY}&invitation_token=${"t".repeat(257)}`));

    test("invitation_token が 256 文字なら招待の受諾へ 302", () =>
      run(
        Effect.gen(function* () {
          const actor = yield* seedAuthenticated("inv-256");
          const token = "t".repeat(256);

          const res = yield* request(actor, `/auth/?${VALID_QUERY}&invitation_token=${token}`, {
            headers: SESSION_COOKIE_HEADER,
          });

          expect(res.status).toBe(302);
          const location = new URL(res.headers.get("location") ?? "", "http://localhost");
          expect(location.pathname).toBe("/auth/signup/accept-invitation");
          expect(location.searchParams.get("invitation_token")).toBe(token);
        }),
      ));
  });
});
