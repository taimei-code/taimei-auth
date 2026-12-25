import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { auth } from "../../auth";
import { issueTestChallenge, seedMfaUser, totpCode } from "../../mfa/__tests__/helpers";
import { answerOf, dbSuite, failed, ok, respond } from "../../__tests__/scenario";
import { attributeSet, browserCookieHeaders } from "../../__tests__/session-helpers";
import { buildAppWith } from "./helpers";

const { it } = dbSuite("mfa-h-challenge-");

const app = buildAppWith(Layer.empty);
const VERIFY = "/api/mfa/challenge/verify";

const challenged = Effect.fnUntraced(function* (name: string) {
  const enabled = yield* seedMfaUser(name);
  const challenge = yield* issueTestChallenge({
    userId: enabled.user.id,
    redirectUrl: "/account/security",
    method: "magic_link",
  });
  return { ...enabled, challengeHeaders: Object.fromEntries(challenge.headers) };
});

describe("MFA チャレンジの API の応答", () => {
  it("正しい TOTP には戻り先を返し、session の cookie を付けてチャレンジの cookie を消す", function* () {
    const c = yield* challenged("pass");

    const response = yield* respond(app, {
      method: "POST",
      path: VERIFY,
      headers: c.challengeHeaders,
      body: { code: yield* totpCode(c.secret), kind: "totp" },
    });

    expect(yield* answerOf(response)).toEqual(ok({ redirect_url: "/account/security" }));
    const setCookies = response.headers.getSetCookie();
    expect(setCookies.map((cookie) => cookie.split("=")[0]).sort()).toEqual([
      "__Host-mfa_login_challenge",
      "__Secure-better-auth.session_token",
    ]);
    const cleared = setCookies.find((cookie) => cookie.startsWith("__Host-mfa_login_challenge="));
    expect(cleared).toMatch(/max-age=0(;|$)/i);
    expect(attributeSet(cleared ?? "")).toContain("Secure");
    const session = yield* Effect.promise(() =>
      auth.api.getSession({ headers: browserCookieHeaders(response) }),
    );
    expect(session?.user.id).toBe(c.user.id);
  });

  it("cookie の無い同一 origin の送信は 401 ChallengeExpired で、Set-Cookie を付けない", function* () {
    const response = yield* respond(app, {
      method: "POST",
      path: VERIFY,
      headers: { "sec-fetch-site": "same-origin" },
      body: { code: "123456", kind: "totp" },
    });

    expect(yield* answerOf(response)).toEqual(failed(401, "ChallengeExpired"));
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("未認証の状態の取得は、有効なチャレンジでも pending だけを返す", function* () {
    const c = yield* challenged("state");

    const response = yield* respond(app, {
      method: "GET",
      path: "/api/mfa/challenge",
      headers: c.challengeHeaders,
    });

    expect(yield* answerOf(response)).toEqual(ok({ pending: true }));
  });
});
