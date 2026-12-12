import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { UnknownRecord } from "../../__tests__/config-invariant-helpers";
import { buildAppWith, requestApp, responseJson } from "./helpers";
import { auth } from "../../auth";
import { AuthApiError } from "../../errors";
import { authApiWith } from "../../__tests__/test-layers";
import { Effect } from "effect";
import { Hono } from "hono";
import {
  cleanupIssuedChallenges,
  enableMfaFor,
  issueTestChallenge,
  totpCode,
  wrongTotpCode,
} from "../../mfa/__tests__/helpers";
import {
  attributeSet,
  browserCookieHeaders,
  requestHeaders,
  tamperCookieSignature,
} from "../../__tests__/session-helpers";
import { challengeKey } from "../../mfa/totp/login-challenge";
import { auditRowsFor, dbTest } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { mountSpaApi } from "../spa-http-api";
import { testKvStore } from "../../__tests__/test-ttl-store";

const P = "mfa-h-challenge-";
const { run } = dbTest(P);

const buildApp = (): Hono => {
  const app = new Hono();
  mountSpaApi(app);
  return app;
};

const cleanupAll = () =>
  run(
    Effect.gen(function* () {
      yield* cleanupIssuedChallenges();
      yield* (yield* TestDb).cleanup();
    }),
  );

const verifyWith = (app: Hono, headers: Headers, body: unknown) =>
  requestApp(app, "/api/mfa/challenge/verify", {
    method: "POST",
    headers: { ...Object.fromEntries(headers), "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("MFA チャレンジ API", () => {
  beforeEach(cleanupAll);
  afterAll(cleanupAll);

  test("正しい TOTP → 200 + Set-Cookie 転送", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("h04");
        const enabled = yield* enableMfaFor(user);
        const challenge = yield* issueTestChallenge({
          userId: user.id,
          redirectUrl: "/account/security",
          method: "magic_link",
        });

        const res = yield* verifyWith(buildApp(), challenge.headers, {
          code: yield* totpCode(enabled.secret),
          kind: "totp",
        });

        expect(res.status).toBe(200);
        expect(yield* responseJson(res, UnknownRecord)).toEqual({
          redirect_url: "/account/security",
        });
        const setCookieNames = res.headers.getSetCookie().map((c) => c.split("=")[0]);
        expect(setCookieNames.sort()).toEqual([
          "__Host-mfa_login_challenge",
          "__Secure-better-auth.session_token",
        ]);
        expect(
          res.headers
            .getSetCookie()
            .filter((cookie) => cookie.startsWith("__Host-mfa_login_challenge="))
            .map((cookie) => attributeSet(cookie).has("Secure")),
        ).toEqual([true]);
        expect(
          res.headers
            .getSetCookie()
            .filter((cookie) => cookie.startsWith("__Host-mfa_login_challenge="))
            .every((cookie) => /max-age=0(;|$)/i.test(cookie)),
        ).toBe(true);
        const session = yield* Effect.promise(() =>
          auth.api.getSession({ headers: browserCookieHeaders(res) }),
        );
        expect(session?.user.id).toBe(user.id);
      }),
    ));

  test("session を発行できなかった通過の試みは成功を返さず、ログインを記録しない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("h04-issue-fail");
        const enabled = yield* enableMfaFor(user);
        const challenge = yield* issueTestChallenge({
          userId: user.id,
          redirectUrl: "/account/security",
          method: "magic_link",
        });
        const sessionStoreDown = buildAppWith(
          authApiWith(() => ({
            issueSession: () =>
              Effect.fail(new AuthApiError({ cause: new Error("session store down") })),
          })),
        );

        const res = yield* verifyWith(sessionStoreDown, challenge.headers, {
          code: yield* totpCode(enabled.secret),
          kind: "totp",
        });

        expect(res.status).not.toBe(200);
        const session = yield* Effect.promise(() =>
          auth.api.getSession({ headers: browserCookieHeaders(res) }),
        );
        expect(session).toBeNull();
        expect(yield* auditRowsFor(user.id, "sign_in")).toEqual([]);
      }),
    ));

  test("同一 origin の cookie 無しの verify は csrf を通り、401 ChallengeExpired", () =>
    run(
      Effect.gen(function* () {
        const res = yield* requestApp(buildApp(), "/api/mfa/challenge/verify", {
          method: "POST",
          headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
          body: JSON.stringify({ code: "123456", kind: "totp" }),
        });

        expect(res.status).toBe(401);
        expect(res.headers.get("content-type")).toBe("application/json");
        expect(yield* responseJson(res, UnknownRecord)).toEqual({ _tag: "ChallengeExpired" });
        expect(res.headers.getSetCookie()).toEqual([]);
      }),
    ));

  test("改ざん cookie → 401 情報漏洩なし", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("e05");
        const enabled = yield* enableMfaFor(user);
        const challenge = yield* issueTestChallenge({
          userId: user.id,
          redirectUrl: "https://app.example.com/dashboard",
          method: "github",
        });
        const tampered = tamperCookieSignature(challenge.signedValue);
        const tamperedHeaders = requestHeaders({
          [challenge.cookieName]: encodeURIComponent(tampered),
        });
        const app = buildApp();

        const verifyRes = yield* verifyWith(app, tamperedHeaders, {
          code: yield* totpCode(enabled.secret),
          kind: "totp",
        });
        const statusRes = yield* requestApp(app, "/api/mfa/challenge", {
          headers: tamperedHeaders,
        });

        expect(verifyRes.status).toBe(401);
        expect(yield* responseJson(verifyRes, UnknownRecord)).toEqual({ _tag: "ChallengeExpired" });
        expect(verifyRes.headers.getSetCookie()).toEqual([]);
        expect(yield* responseJson(statusRes, UnknownRecord)).toEqual({ pending: false });
      }),
    ));

  test("期限切れ (TTL store 消滅) → 401 情報漏洩なし", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("m08");
        const enabled = yield* enableMfaFor(user);
        const challenge = yield* issueTestChallenge({
          userId: user.id,
          redirectUrl: "/account/security",
          method: "magic_link",
        });
        yield* Effect.sync(() => testKvStore.delete(challengeKey(challenge.challengeId)));

        const res = yield* verifyWith(buildApp(), challenge.headers, {
          code: yield* totpCode(enabled.secret),
          kind: "totp",
        });

        expect(res.status).toBe(401);
        expect(yield* responseJson(res, UnknownRecord)).toEqual({ _tag: "ChallengeExpired" });
        expect(res.headers.getSetCookie()).toEqual([]);
      }),
    ));

  test("最後の試行を誤コードで使う → チャレンジ期限切れと同じ 401 を返し、Set-Cookie を付けない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("exhausted");
        const enabled = yield* enableMfaFor(user);
        const app = buildApp();
        const issue = () =>
          issueTestChallenge({
            userId: user.id,
            redirectUrl: "/account/security",
            method: "magic_link",
          });

        const exhaustedChallenge = yield* issue();
        for (let attempt = 1; attempt <= 4; attempt++) {
          yield* verifyWith(app, exhaustedChallenge.headers, {
            code: yield* wrongTotpCode(enabled.secret),
            kind: "totp",
          });
        }
        const exhausted = yield* verifyWith(app, exhaustedChallenge.headers, {
          code: yield* wrongTotpCode(enabled.secret),
          kind: "totp",
        });

        const vanishedChallenge = yield* issue();
        yield* Effect.sync(() => testKvStore.delete(challengeKey(vanishedChallenge.challengeId)));
        const vanished = yield* verifyWith(app, vanishedChallenge.headers, {
          code: yield* totpCode(enabled.secret),
          kind: "totp",
        });

        expect(exhausted.status).toBe(401);
        expect(exhausted.status).toBe(vanished.status);
        expect(yield* responseJson(exhausted, UnknownRecord)).toEqual(
          yield* responseJson(vanished, UnknownRecord),
        );
        expect(exhausted.headers.getSetCookie()).toEqual([]);
        expect(vanished.headers.getSetCookie()).toEqual([]);
      }),
    ));

  test("未認証の状態取得は有効なチャレンジでも pending だけを返し、userId を出さない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("status");
        yield* enableMfaFor(user);
        const challenge = yield* issueTestChallenge({
          userId: user.id,
          redirectUrl: "https://app.example.com/dashboard",
          method: "github",
        });

        const res = yield* requestApp(buildApp(), "/api/mfa/challenge", {
          headers: challenge.headers,
        });

        expect(res.status).toBe(200);
        expect(yield* responseJson(res, UnknownRecord)).toEqual({ pending: true });
      }),
    ));
});
