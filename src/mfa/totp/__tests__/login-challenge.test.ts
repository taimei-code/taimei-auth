import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { auth } from "../../../auth";
import { auditPayloadOf, auditRowsFor } from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import { recordSentry } from "../../../__tests__/sentry-recorder";
import {
  browserCookieHeaders,
  requestHeaders,
  tamperCookieSignature,
  TEST_CLIENT_IP,
  TEST_USER_AGENT,
} from "../../../__tests__/session-helpers";
import { authApiWith } from "../../../__tests__/test-layers";
import { testKvStore } from "../../../__tests__/test-ttl-store";
import { AuthApiError, TtlStoreError } from "../../../errors";
import { TtlStore } from "../../../ttl-store-service";
import {
  enableMfaFor,
  issueTestChallenge,
  seedMfaUser,
  totpCode,
  wrongTotpCode,
} from "../../__tests__/helpers";
import { ChallengeExpired, InvalidCode, Locked } from "../../errors";
import type { MfaCodeKind } from "../../mfa-contract";
import { completeLoginChallenge } from "../complete-login-challenge";
import {
  attemptsKey,
  type ChallengeMethod,
  challengeKey,
  openLoginChallenge,
  peekLoginChallenge,
  readLoginChallengeState,
  userAttemptsKey,
} from "../login-challenge";
import { disable } from "../disable-mfa";
import { readOwnedMfaStatus } from "../registration";

const { it } = dbSuite("mfa-lc-");

const CONSUMER_CALLBACK = "https://app.example.com/dashboard";

type Issued = { readonly method?: ChallengeMethod; readonly redirectUrl?: string };

const challenged = Effect.fnUntraced(function* (name: string, issued: Issued = {}) {
  const enabled = yield* seedMfaUser(name);
  const challenge = yield* issueTestChallenge({
    userId: enabled.user.id,
    redirectUrl: issued.redirectUrl ?? CONSUMER_CALLBACK,
    method: issued.method ?? "magic_link",
  });
  const send = (code: string, kind: MfaCodeKind = "totp") =>
    completeLoginChallenge(challenge.headers, { code, kind });
  const rejection = (code: string, kind?: MfaCodeKind) => Effect.flip(send(code, kind));
  const sendWrong = (times: number) =>
    Effect.gen(function* () {
      for (let attempt = 1; attempt <= times; attempt++) {
        yield* rejection(yield* wrongTotpCode(enabled.secret));
      }
    });
  return {
    ...enabled,
    ...challenge,
    send,
    rejection,
    sendWrong,
    state: readLoginChallengeState(challenge.headers),
    signIns: Effect.map(auditRowsFor(enabled.user.id, "sign_in"), (rows) =>
      rows.map(auditPayloadOf),
    ),
  };
});

const signedInBy = (method: ChallengeMethod) => ({
  method,
  ip: TEST_CLIENT_IP,
  userAgent: TEST_USER_AGENT,
});

type Challenged = Effect.Success<ReturnType<typeof challenged>>;

const UNUSABLE_COOKIES: ReadonlyArray<readonly [string, (c: Challenged) => Headers]> = [
  ["cookie が無い", () => requestHeaders()],
  [
    "cookie の署名が改ざんされた",
    (c) =>
      requestHeaders({
        [c.cookieName]: encodeURIComponent(tamperCookieSignature(c.signedValue)),
      }),
  ],
  [
    "保存したチャレンジが消えた",
    (c) => {
      testKvStore.delete(challengeKey(c.challengeId));
      return c.headers;
    },
  ],
];

describe("ログインチャレンジ", () => {
  const sentry = recordSentry();

  it("発行するチャレンジの cookie は __Host- の名前で、600 秒、HttpOnly、Secure、SameSite=Lax、Domain なし", function* () {
    const c = yield* challenged("issue");

    const issued = yield* openLoginChallenge({
      userId: c.user.id,
      redirectUrl: CONSUMER_CALLBACK,
      method: "github",
    });

    expect(issued).toEqual<unknown>({
      name: "__Host-mfa_login_challenge",
      value: expect.stringMatching(/.+\..+/),
      attributes: { maxAge: 600, path: "/", httpOnly: true, sameSite: "Lax", secure: true },
    });
    expect(yield* c.state).toEqual({ pending: true });
  });

  it.each(UNUSABLE_COOKIES)(
    "%s request は pending でなく、正しいコードでも ChallengeExpired で、ログインを記録しない",
    function* ([name, headersOf]) {
      const c = yield* challenged(`unusable-${UNUSABLE_COOKIES.findIndex(([n]) => n === name)}`);
      const headers = headersOf(c);

      expect(yield* readLoginChallengeState(headers)).toEqual({ pending: false });
      const verify = completeLoginChallenge(headers, {
        code: yield* totpCode(c.secret),
        kind: "totp",
      });
      expect(yield* Effect.flip(verify)).toBeInstanceOf(ChallengeExpired);
      expect(yield* c.signIns).toEqual([]);
    },
  );

  it("保存の形 (userId、redirectUrl、method の JSON) から user と戻り先と方法を読む", function* () {
    const c = yield* challenged("stored", { redirectUrl: "/account" });
    yield* TtlStore.use((r) =>
      r.set(
        challengeKey(c.challengeId),
        `{"userId":"mfa-lc-stored","redirectUrl":"${CONSUMER_CALLBACK}","method":"github"}`,
        600,
      ),
    );

    expect(yield* peekLoginChallenge(c.headers)).toEqual({
      userId: "mfa-lc-stored",
      redirectUrl: CONSUMER_CALLBACK,
      method: "github",
      challengeId: c.challengeId,
    });
  });

  it("TOTP で通過すると session を発行してチャレンジの cookie を消し、ログインを記帳し、チャレンジは 1 回だけ使える", function* () {
    const c = yield* challenged("pass", { redirectUrl: "/account/security" });

    const passed = yield* c.send(yield* totpCode(c.secret));

    expect(passed.redirectUrl).toBe("/account/security");
    const setCookies = passed.forwardedHeaders.getSetCookie();
    const { authCookies } = yield* Effect.promise(() => auth.$context);
    const issued = (name: string) => setCookies.filter((cookie) => cookie.startsWith(`${name}=`));
    expect(issued(authCookies.sessionToken.name)).toEqual<unknown>([
      expect.stringMatching(/Max-Age=[1-9]\d*/),
    ]);
    expect(issued(authCookies.sessionData.name)).toEqual([]);
    expect(issued("__Host-mfa_login_challenge")).toEqual<unknown>([
      expect.stringMatching(/max-age=0/i),
    ]);
    const session = yield* Effect.promise(() =>
      auth.api.getSession({
        headers: browserCookieHeaders(new Response(null, { headers: passed.forwardedHeaders })),
      }),
    );
    expect(session?.user.id).toBe(c.user.id);
    expect(yield* c.signIns).toEqual([signedInBy("magic_link")]);

    expect(yield* c.rejection(yield* totpCode(c.secret, 1))).toBeInstanceOf(ChallengeExpired);
    expect(yield* c.state).toEqual({ pending: false });
  });

  it("リカバリーコードで通過するとコードの残りが 1 減り、一次認証の方法 github でログインを記帳する", function* () {
    const c = yield* challenged("recovery", { method: "github" });

    yield* c.send(c.recoveryCodes[0], "recovery_code");

    expect(yield* readOwnedMfaStatus(c.actor)).toMatchObject({ recoveryCodesRemaining: 9 });
    expect(yield* c.signIns).toEqual([signedInBy("github")]);
  });

  it("ほかのログインで使い終えたコードは InvalidCode で、チャレンジは残り、次のコードで通れる", function* () {
    const c = yield* challenged("spent-code");
    const code = yield* totpCode(c.secret);
    yield* c.send(code);
    const next = yield* issueTestChallenge({
      userId: c.user.id,
      redirectUrl: CONSUMER_CALLBACK,
      method: "magic_link",
    });

    const rejected = yield* Effect.flip(
      completeLoginChallenge(next.headers, { code, kind: "totp" }),
    );

    expect(rejected).toBeInstanceOf(InvalidCode);
    expect(yield* readLoginChallengeState(next.headers)).toEqual({ pending: true });
    yield* completeLoginChallenge(next.headers, {
      code: yield* totpCode(c.secret, 1),
      kind: "totp",
    });
  });

  it("チャレンジの消費で並行送信に負けた側は、リカバリーコードを使わない", function* () {
    const c = yield* challenged("recovery-race-loser");
    const ttlStore = yield* TtlStore;

    const rejected = yield* c
      .rejection(c.recoveryCodes[0], "recovery_code")
      .pipe(
        Effect.provideService(TtlStore, { ...ttlStore, getAndDelete: () => Effect.succeed(null) }),
      );

    expect(rejected).toBeInstanceOf(ChallengeExpired);
    expect(yield* readOwnedMfaStatus(c.actor)).toMatchObject({ recoveryCodesRemaining: 10 });
  });

  const exhaustedWarnings = () =>
    sentry.messages.filter(
      (m) =>
        m.message === "mfa: login challenge attempt budget exhausted" &&
        m.context?.tags?.component === "mfa-login-challenge",
    );

  it("誤コードは 4 回目まで InvalidCode で pending のまま、5 回目でチャレンジを破棄して、以後は正しいコードでも ChallengeExpired", function* () {
    const c = yield* challenged("attempts");

    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(yield* c.rejection(yield* wrongTotpCode(c.secret))).toBeInstanceOf(InvalidCode);
      expect(yield* c.state).toEqual({ pending: true });
    }
    expect(exhaustedWarnings()).toHaveLength(0);

    expect(yield* c.rejection(yield* wrongTotpCode(c.secret))).toBeInstanceOf(ChallengeExpired);
    expect(yield* c.state).toEqual({ pending: false });
    expect(exhaustedWarnings()).toHaveLength(1);
    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(ChallengeExpired);
    expect(yield* c.signIns).toEqual([]);
  });

  it("誤コード 4 回の後なら、5 回目の正しいコードで通過する", function* () {
    const c = yield* challenged("budget-inside");
    yield* c.sendWrong(4);

    yield* c.send(yield* totpCode(c.secret));

    expect(yield* c.signIns).toHaveLength(1);
  });

  it("並行送信で試行枠を超えた送信は、正しいコードでもチャレンジを破棄して ChallengeExpired", function* () {
    const c = yield* challenged("budget-overrun");
    testKvStore.set(attemptsKey(c.challengeId), "5", 60);

    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(ChallengeExpired);
    expect(yield* c.state).toEqual({ pending: false });
  });

  it("チャレンジを消せなくても最後の誤コードには ChallengeExpired を返し、消し損ねを Sentry に記録する", function* () {
    const c = yield* challenged("expire-delete-fails");
    yield* c.sendWrong(4);
    const ttlStore = yield* TtlStore;

    const rejected = yield* c.rejection(yield* wrongTotpCode(c.secret)).pipe(
      Effect.provideService(TtlStore, {
        ...ttlStore,
        delete: () => Effect.fail(new TtlStoreError({ cause: new Error("test: delete failed") })),
      }),
    );

    expect(rejected).toBeInstanceOf(ChallengeExpired);
    expect(sentry.exceptions.map(([, context]) => context?.tags?.component)).toEqual([
      "mfa-login-challenge",
    ]);
  });

  it("試行の回数を数えられない時は、正しいコードでも Locked でチャレンジは残る (fail-closed)", function* () {
    const c = yield* challenged("unavailable");
    testKvStore.set(attemptsKey(c.challengeId), "not-a-number", 60);

    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(Locked);
    expect(yield* c.state).toEqual({ pending: true });
  });

  it("アカウントの試行枠は 50 回目の正しいコードまで通し、通過すると 0 回に戻す", function* () {
    const c = yield* challenged("user-budget-inside");
    testKvStore.set(userAttemptsKey(c.user.id), "49", 60);

    yield* c.send(yield* totpCode(c.secret));

    expect(testKvStore.get(userAttemptsKey(c.user.id))).toBeNull();
  });

  it("アカウントの試行枠を使い切ると、正しいコードでも Locked でチャレンジは残り、Sentry に利用者を書かずに記録する", function* () {
    const c = yield* challenged("user-budget-overrun");
    testKvStore.set(userAttemptsKey(c.user.id), "50", 60);

    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(Locked);
    expect(yield* c.state).toEqual({ pending: true });
    expect(sentry.messages).toEqual([
      {
        message: "mfa: login attempt budget of the user exhausted",
        context: { level: "warning", tags: { component: "mfa-login-attempt-budget" } },
      },
    ]);
  });

  it("アカウントの試行枠を使い切った送信は、チャレンジの枠を減らさない", function* () {
    const c = yield* challenged("user-budget-first");
    testKvStore.set(userAttemptsKey(c.user.id), "50", 60);
    yield* c.sendWrong(6);

    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(Locked);
    expect(testKvStore.get(attemptsKey(c.challengeId))).toBeNull();
  });

  it("試行枠を使い切った後でも、MFA を無効にして登録し直すと、新しい認証アプリのコードで通れる", function* () {
    const c = yield* challenged("user-budget-reenrolled");
    testKvStore.set(userAttemptsKey(c.user.id), "50", 60);
    yield* disable({
      actor: c.actor,
      headers: c.session.headers,
      code: yield* totpCode(c.secret),
      kind: "totp",
    });
    const { secret } = yield* enableMfaFor(c.user);

    yield* c.send(yield* totpCode(secret));

    expect(yield* c.signIns).toHaveLength(1);
  });

  it("アカウントの試行の回数を数えられない時は、正しいコードでも Locked (fail-closed)", function* () {
    const c = yield* challenged("user-budget-unavailable");
    testKvStore.set(userAttemptsKey(c.user.id), "not-a-number", 60);

    expect(yield* c.rejection(yield* totpCode(c.secret))).toBeInstanceOf(Locked);
  });

  it("チャレンジの発行後に MFA が無効になると、NotEnabled を明かさず ChallengeExpired", function* () {
    const c = yield* challenged("cross");
    yield* disable({
      actor: c.actor,
      headers: c.session.headers,
      code: yield* totpCode(c.secret),
      kind: "totp",
    });

    expect(yield* c.rejection(yield* totpCode(c.secret, 1))).toBeInstanceOf(ChallengeExpired);
  });

  it("信頼できない戻り先は、通過の後に /account へ置き換える", function* () {
    const c = yield* challenged("redirect", { redirectUrl: "https://evil.example.net/phish" });

    expect((yield* c.send(yield* totpCode(c.secret))).redirectUrl).toBe("/account");
  });

  it("session の発行に失敗するとログインを記帳せず、チャレンジは消費済みで再送は ChallengeExpired (fail-closed)", function* () {
    const c = yield* challenged("issue-fail");
    const down = new AuthApiError({ cause: new Error("session store unavailable") });

    const failed = yield* c
      .rejection(yield* totpCode(c.secret))
      .pipe(Effect.provide(authApiWith(() => ({ issueSession: () => Effect.fail(down) }))));

    expect(failed).toBe(down);
    expect(yield* c.signIns).toEqual([]);
    expect(yield* c.rejection(yield* totpCode(c.secret, 1))).toBeInstanceOf(ChallengeExpired);
  });
});
