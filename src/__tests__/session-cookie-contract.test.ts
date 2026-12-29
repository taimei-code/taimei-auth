import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { auth } from "../auth";
import { AuthApi } from "../auth-service";
import { sessionCookieOf } from "../session-cookie";
import { dbSuite } from "./scenario";
import {
  attributeSet,
  issuedSessionSetCookies,
  loginWithMagicLink,
  SIGNED_COOKIE_VALUE,
  setCookieValue,
} from "./session-helpers";
import { seedUser } from "./test-db";

const { it } = dbSuite("cookie-contract-");

const HANDLED_ATTRIBUTE_KEYS = [
  "domain",
  "expires",
  "httpOnly",
  "maxAge",
  "partitioned",
  "path",
  "prefix",
  "priority",
  "sameSite",
  "secure",
];

type User = { readonly id: string; readonly email: string };

const login = (user: User) =>
  loginWithMagicLink({ email: user.email, callbackURL: "https://app.example.com/dashboard" });

const viaAuthApi = (user: User) =>
  AuthApi.use((authApi) => authApi.issueSession(user.id)).pipe(
    Effect.flatMap(issuedSessionSetCookies),
  );

const viaMagicLink = (user: User) =>
  Effect.flatMap(login(user), ({ response }) => issuedSessionSetCookies(response.headers));

const maxAgeOf = (setCookie: string) => Number(/Max-Age=(\d+)/.exec(setCookie)?.[1]);

describe("発行した session cookie を request の cookie header に戻すと、auth ホストが値を読み、session を検証できる", () => {
  it.each([
    ["AuthApi.issueSession", viaAuthApi],
    ["better-auth 本体 (magic link ログイン)", viaMagicLink],
  ])(
    "%s は session cookie をちょうど 1 本、__Secure- の付いた名前と Secure 属性と percent-encode した署名付きの値で発行し (本番以外でも)、そのまま戻すと同じ user の session になる",
    function* ([, issue]) {
      const user = yield* seedUser("roundtrip");

      const cookies = yield* issue(user);

      expect(cookies).toHaveLength(1);
      const value = setCookieValue(cookies[0]);
      expect(cookies[0].split("=")[0]).toBe("__Secure-better-auth.session_token");
      expect(attributeSet(cookies[0]).has("Secure")).toBe(true);
      expect(value).toBe(encodeURIComponent(decodeURIComponent(value)));
      expect(decodeURIComponent(value)).toMatch(SIGNED_COOKIE_VALUE);

      const headers = new Headers({ cookie: cookies[0].split(";")[0] });
      expect(sessionCookieOf(headers)).toBe(value);
      const session = yield* AuthApi.use((authApi) => authApi.getSession(headers));
      expect(session?.user.id).toBe(user.id);
    },
  );
});

describe("2 つの発行経路の session cookie は、属性が同じ", () => {
  it("AuthApi.issueSession の Set-Cookie は better-auth 本体 (magic link ログイン) と同じ属性の集合を持ち、Max-Age の差は 5 秒以内", function* () {
    const [issued] = yield* viaAuthApi(yield* seedUser("auth-api"));
    const [primary] = yield* viaMagicLink(yield* seedUser("primary"));

    expect(attributeSet(issued)).toEqual(attributeSet(primary));
    expect(Math.abs(maxAgeOf(issued) - maxAgeOf(primary))).toBeLessThanOrEqual(5);
  });

  it("better-auth の session cookie の属性の key は、AuthApi.issueSession が使う hono の serialize が扱う key に収まる", function* () {
    const context = yield* Effect.promise(() => auth.$context);
    const { attributes } = context.createAuthCookie("session_token");

    expect(Object.keys(attributes).filter((key) => !HANDLED_ATTRIBUTE_KEYS.includes(key))).toEqual(
      [],
    );
  });
});
