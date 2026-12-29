import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import type { Hono } from "hono";
import {
  countMfaTotpRows,
  findMfaTotpRow,
  secretFromTotpUri,
  seedMfaUser,
  totpCode,
} from "../../mfa/__tests__/helpers";
import { MfaEnrollment } from "../../mfa/mfa-contract";
import { auditPayloadOf, auditRowsFor } from "../../__tests__/live-runner";
import { answerOf, dbSuite, ok, respond, UNREADABLE_BODY } from "../../__tests__/scenario";
import {
  ageStoredSession,
  createSessionFor,
  PAST_REAUTHENTICATION_WINDOW_MS,
  TEST_CLIENT_IP,
  TEST_USER_AGENT,
  type TestSession,
  WITHIN_REAUTHENTICATION_WINDOW_MS,
} from "../../__tests__/session-helpers";
import { auditFailingLayer, authApiWith } from "../../__tests__/test-layers";
import { bodyOf, buildAppWith, expectReauthenticationRequired } from "./helpers";
import { seedUser } from "../../__tests__/test-db";

const { it } = dbSuite("mfa-h-account-");

const STATUS = "/api/account/mfa";
const ENROLL = "/api/account/mfa/enroll";
const ACTIVATE = "/api/account/mfa/activate";
const DISABLE = "/api/account/mfa/disable";

const app = buildAppWith(Layer.empty);

const answered = (
  method: "GET" | "POST",
  path: string,
  from: TestSession,
  body?: unknown,
  on = app,
) => respond(on, { method, path, body, headers: Object.fromEntries(from.headers) });

const send = (path: string, from: TestSession, body?: unknown, on: Hono = app) =>
  Effect.flatMap(answered("POST", path, from, body, on), answerOf);

const statusOf = (from: TestSession) => Effect.flatMap(answered("GET", STATUS, from), answerOf);

const signedUp = Effect.fnUntraced(function* (name: string) {
  const user = yield* seedUser(name);
  return { user, session: yield* createSessionFor(user.id) };
});

const enrollBy = Effect.fnUntraced(function* (session: TestSession, on: Hono = app) {
  const enrollment = bodyOf(yield* send(ENROLL, session, undefined, on), MfaEnrollment);
  const secret = secretFromTotpUri(enrollment.totpUri);
  const activation = Effect.map(totpCode(secret), (code) => ({
    code,
    enrollment_id: enrollment.enrollmentId,
  }));
  return { enrollment, secret, activation };
});

const age = (session: TestSession, sinceCreatedMs: number) =>
  ageStoredSession(session.token, { sinceCreatedMs });

describe("MFA の API の応答", () => {
  it("状態は有効かどうかとリカバリーコードの残りだけを返す", function* () {
    const { session } = yield* seedMfaUser("status");

    expect(yield* statusOf(session)).toEqual(ok({ enabled: true, recovery_codes_remaining: 10 }));
  });

  it("登録は otpauth の URI とリカバリーコードと登録の識別子だけを返す", function* () {
    const { session } = yield* signedUp("enroll");

    expect(yield* send(ENROLL, session)).toEqual(
      ok({
        totp_uri: expect.stringContaining("secret="),
        recovery_codes: expect.any(Array),
        enrollment_id: expect.stringMatching(/.+/),
      }),
    );
  });

  it("有効化と無効化の成功の応答は、better-auth が返した Set-Cookie を 1 つずつ付ける", function* () {
    const cookies = ["a=1; Path=/; HttpOnly", "b=2; Path=/; HttpOnly"];
    const forwarding = buildAppWith(
      authApiWith(() => ({
        revokeOtherSessions: () =>
          Effect.succeed(new Headers(cookies.map((cookie) => ["set-cookie", cookie]))),
      })),
    );
    const { session } = yield* signedUp("cookies");
    const { activation, secret } = yield* enrollBy(session, forwarding);

    const activated = yield* answered("POST", ACTIVATE, session, yield* activation, forwarding);
    const disabled = yield* answered(
      "POST",
      DISABLE,
      session,
      { code: yield* totpCode(secret, 1), kind: "totp" },
      forwarding,
    );

    for (const response of [activated, disabled]) {
      expect(response.headers.getSetCookie()).toEqual(cookies);
      expect(yield* answerOf(response)).toEqual(ok({ ok: true }));
    }
  });

  it("他人の userId を送っても、本人の MFA だけを無効にする", function* () {
    const actor = yield* seedMfaUser("actor");
    const victim = yield* seedMfaUser("victim");

    const answer = yield* send(DISABLE, actor.session, {
      code: yield* totpCode(actor.secret),
      kind: "totp",
      userId: victim.user.id,
      user_id: victim.user.id,
    });

    expect(answer).toEqual(ok({ ok: true }));
    expect(yield* countMfaTotpRows(actor.user.id)).toBe(0);
    expect((yield* findMfaTotpRow(victim.user.id))?.verifiedAt).not.toBeNull();
  });

  it.each([
    ["無い", { code: "123456" }],
    ["空文字", { code: "123456", enrollment_id: "" }],
    ["数値", { code: "123456", enrollment_id: 42 }],
  ])("有効化の enrollment_id が%sなら、本文の無い 400 を返す", function* ([name, body]) {
    const { session } = yield* signedUp(`invalid-${name}`);

    expect(yield* send(ACTIVATE, session, body)).toEqual(UNREADABLE_BODY);
  });
});

const PROTECTED = [
  ["登録", "mfa.enroll", "mfa_enroll"],
  ["有効化", "mfa.activate", "mfa_activate"],
] as const;

type Endpoint = (typeof PROTECTED)[number][1];

const requestFor = Effect.fnUntraced(function* (endpoint: Endpoint, session: TestSession) {
  if (endpoint === "mfa.enroll") return { path: ENROLL, body: undefined };
  const { activation } = yield* enrollBy(session);
  return { path: ACTIVATE, body: yield* activation };
});

const rejections = (userId: string) =>
  Effect.map(auditRowsFor(userId, "reauthentication_rejected"), (rows) => rows.map(auditPayloadOf));

const rejectionOf = (operation: string) => ({
  operation,
  ip: TEST_CLIENT_IP,
  userAgent: TEST_USER_AGENT,
});

describe("MFA の登録と有効化は、発行から 10 分以内の session にだけ許す", () => {
  it.each(PROTECTED)(
    "発行から 9 分の session の%sは通り、再認証の拒否を記録しない",
    function* ([name, endpoint]) {
      const { user, session } = yield* signedUp(`within-${name}`);
      const request = yield* requestFor(endpoint, session);
      yield* age(session, WITHIN_REAUTHENTICATION_WINDOW_MS);

      expect((yield* send(request.path, session, request.body)).status).toBe(200);
      expect(yield* rejections(user.id)).toEqual([]);
    },
  );

  it.each(PROTECTED)(
    "発行から 10 分を過ぎた session の%sは、画面が判別できる失敗で拒み、何も変えず、拒んだ操作の audit を 1 件残す",
    function* ([name, endpoint, operation]) {
      const { user, session } = yield* signedUp(`past-${name}`);
      const request = yield* requestFor(endpoint, session);
      yield* age(session, PAST_REAUTHENTICATION_WINDOW_MS);

      expectReauthenticationRequired(endpoint, yield* send(request.path, session, request.body));

      expect(yield* rejections(user.id)).toEqual([rejectionOf(operation)]);
      expect(yield* countMfaTotpRows(user.id)).toBe(endpoint === "mfa.enroll" ? 0 : 1);
      expect(yield* statusOf(session)).toEqual(ok({ enabled: false, recovery_codes_remaining: 0 }));
    },
  );

  it.each(PROTECTED)(
    "試行枠を使い切った古い session の%sは 429 になり、再認証の拒否の audit を増やさない (試行枠を先に数える)",
    function* ([name, endpoint]) {
      const { user, session } = yield* signedUp(`budget-${name}`);
      const path = endpoint === "mfa.enroll" ? ENROLL : ACTIVATE;
      const body =
        endpoint === "mfa.enroll" ? undefined : { code: "000000", enrollment_id: "enrollment" };
      yield* age(session, PAST_REAUTHENTICATION_WINDOW_MS);
      for (let attempt = 0; attempt < 10; attempt++) yield* send(path, session, body);
      expect(yield* rejections(user.id)).toHaveLength(10);

      expect(yield* send(path, session, body)).toEqual({
        status: 429,
        body: { _tag: "RateLimited" },
      });
      expect(yield* rejections(user.id)).toHaveLength(10);
    },
  );

  it("有効化が拒否された後にログインし直すと、登録は同じ内容を返し、認証アプリを登録し直さずに有効化できる", function* () {
    const { user, session } = yield* signedUp("resume");
    const first = yield* enrollBy(session);
    yield* age(session, PAST_REAUTHENTICATION_WINDOW_MS);
    expectReauthenticationRequired(
      "mfa.activate",
      yield* send(ACTIVATE, session, yield* first.activation),
    );

    const again = yield* createSessionFor(user.id);
    const replayed = yield* enrollBy(again);

    expect(replayed.enrollment.enrollmentId).toBe(first.enrollment.enrollmentId);
    expect(replayed.secret).toBe(first.secret);
    expect(yield* send(ACTIVATE, again, yield* replayed.activation)).toEqual(ok({ ok: true }));
    expect(yield* statusOf(again)).toEqual(ok({ enabled: true, recovery_codes_remaining: 10 }));
  });

  it("session の更新時刻が新しくても、発行から 10 分を過ぎていれば拒む", function* () {
    const { session } = yield* signedUp("extended");
    yield* ageStoredSession(session.token, {
      sinceCreatedMs: PAST_REAUTHENTICATION_WINDOW_MS,
      sinceUpdatedMs: 0,
    });

    expectReauthenticationRequired("mfa.enroll", yield* send(ENROLL, session));
  });

  it("拒否の audit の記帳が失敗しても、応答は変わらない", function* () {
    const { session } = yield* signedUp("audit-down");
    yield* age(session, PAST_REAUTHENTICATION_WINDOW_MS);
    const failing = buildAppWith(auditFailingLayer("audit store down"));

    expectReauthenticationRequired("mfa.enroll", yield* send(ENROLL, session, undefined, failing));
  });

  it("無効化は、発行から 10 分を過ぎた session でも正しいコードで成功する", function* () {
    const { user, session, secret } = yield* seedMfaUser("old-disable");
    yield* age(session, PAST_REAUTHENTICATION_WINDOW_MS);

    expect(yield* send(DISABLE, session, { code: yield* totpCode(secret), kind: "totp" })).toEqual(
      ok({ ok: true }),
    );
    expect(yield* countMfaTotpRows(user.id)).toBe(0);
  });
});
