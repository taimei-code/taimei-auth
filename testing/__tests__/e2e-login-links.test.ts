import { describe, expect } from "bun:test";
import { UnknownRecord } from "../../src/__tests__/config-invariant-helpers";
import { buildTestApp } from "../../src/__tests__/test-app";
import { TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { Effect, Schema } from "effect";
import { AuthApi } from "../../src/auth-service";
import { getTrustedOrigins } from "../../src/env";
import { dbSuite, jsonPost } from "../../src/__tests__/scenario";
import { browserCookieHeaders, sessionUserIdOf } from "../../src/__tests__/session-helpers";
import { requestApp, responseJson } from "../../src/handlers/__tests__/helpers";
import { TestDb } from "../../src/__tests__/test-db";
import { authHostOrigin } from "../auth-host-origin";
import { e2eLoginLinkRoutes } from "../e2e-login-links";

const { it } = dbSuite("login-links-test-");
const [trustedOrigin] = getTrustedOrigins();
if (trustedOrigin === undefined) {
  throw new Error("AUTH_TRUSTED_ORIGINS is empty; the testing API refuses every returnTo");
}
const LoginLink = Schema.Struct({ loginUrl: Schema.String });
const RETURN_TO = `${trustedOrigin}/account`;

const app = buildTestApp();
app.route("/", e2eLoginLinkRoutes());

const requestLoginLink = (body: { email: string; returnTo: string }) =>
  requestApp(app, `${TESTING_PATH}/login-links`, jsonPost(body));

describe("e2e は、既存の利用者の email でログイン URL を受け取り、画面から Magic Link を送らずにログインする", () => {
  it("既存の利用者の email と trusted な returnTo を送ると、開くとその利用者でログインした状態になる URL を返す", function* () {
    const user = yield* (yield* TestDb).seedUser("existing");

    const response = yield* requestLoginLink({ email: user.email, returnTo: RETURN_TO });
    expect(response.status).toBe(200);
    const { loginUrl } = yield* responseJson(response, LoginLink);

    const url = new URL(loginUrl);
    const opened = yield* requestApp(app, `${url.pathname}${url.search}`);
    expect(opened.headers.get("location")).toBe(RETURN_TO);
    expect(yield* sessionUserIdOf(browserCookieHeaders(opened))).toBe(user.id);
  });

  it("trusted でない origin の returnTo は 400", function* () {
    const user = yield* (yield* TestDb).seedUser("untrusted");
    const response = yield* requestLoginLink({
      email: user.email,
      returnTo: "https://attacker.example/",
    });
    expect(response.status).toBe(400);
  });
});

const signedInCookie = (email: string) =>
  Effect.gen(function* () {
    const response = yield* requestLoginLink({ email, returnTo: RETURN_TO });
    const { loginUrl } = yield* responseJson(response, LoginLink);
    const url = new URL(loginUrl);
    return browserCookieHeaders(yield* requestApp(app, `${url.pathname}${url.search}`));
  });

const ageSession = (headers: Headers, issuedSecondsAgo: number, origin = authHostOrigin()) =>
  requestApp(
    app,
    `${TESTING_PATH}/session-age`,
    jsonPost({ issuedSecondsAgo }, { ...Object.fromEntries(headers), origin }),
  );

const startMfaEnrollment = (headers: Headers) =>
  requestApp(app, "/api/account/mfa/enroll", {
    method: "POST",
    headers: { ...Object.fromEntries(headers), "sec-fetch-site": "same-origin" },
  });

const OVER_A_YEAR = 365 * 24 * 60 * 60 + 1;

describe("e2e は、ログイン中の session を古くして、再認証が要る状態を待たずに作る", () => {
  it.each([
    ["601 秒経ったことにする", 601, undefined, 204, 403],
    ["60 秒経ったことにする", 60, undefined, 204, 200],
    ["auth ホストでない Origin から求める", 601, "https://attacker.example", 403, 200],
    ["1 年を超える秒数を求める", OVER_A_YEAR, undefined, 400, 200],
  ])(
    "%s と、要求と、同じ session の MFA の登録は、決まった status になる",
    function* ([, seconds, origin, aged, enrolled]) {
      const user = yield* (yield* TestDb).seedUser("aged");
      const cookie = yield* signedInCookie(user.email);

      const response = yield* ageSession(cookie, seconds, origin);
      const enrollment = yield* startMfaEnrollment(cookie);

      expect([response.status, enrollment.status]).toEqual([aged, enrolled]);
      if (enrollment.status === 403) {
        expect(yield* responseJson(enrollment, UnknownRecord)).toEqual({
          _tag: "ReauthenticationRequired",
        });
      }
      expect(yield* sessionUserIdOf(cookie)).toBe(user.id);
    },
  );

  it("ログインしていない要求は、session を古くできずに 403 になる", function* () {
    const response = yield* ageSession(new Headers(), 601);

    expect(response.status).toBe(403);
  });
});

const SentLink = Schema.Struct({ url: Schema.NullOr(Schema.String) });

const requestSentLink = (email: string, origin = authHostOrigin()) =>
  requestApp(app, `${TESTING_PATH}/sent-links`, jsonPost({ email }, { origin }));

describe("e2e は、画面から送ったメールの link を、宛先の email で受け取る", () => {
  it("最後に送ったメールの link を 1 度だけ返し、残りが無ければ null を返す", function* () {
    const user = yield* (yield* TestDb).seedUser("mailed");
    yield* AuthApi.use((authApi) =>
      authApi.signInMagicLink({ email: user.email, callbackURL: RETURN_TO }),
    );

    const { url } = yield* responseJson(yield* requestSentLink(user.email), SentLink);
    expect(new URL(url ?? "").searchParams.get("callbackURL")).toBe(RETURN_TO);
    expect(yield* responseJson(yield* requestSentLink(user.email), SentLink)).toEqual({
      url: null,
    });
  });

  it("auth ホストでない Origin からの要求は 403 で、link を消さない", function* () {
    const user = yield* (yield* TestDb).seedUser("mailed-refused");
    yield* AuthApi.use((authApi) =>
      authApi.signInMagicLink({ email: user.email, callbackURL: RETURN_TO }),
    );

    const refused = yield* requestSentLink(user.email, "https://attacker.example");
    expect(refused.status).toBe(403);
    expect((yield* responseJson(yield* requestSentLink(user.email), SentLink)).url).not.toBeNull();
  });
});
