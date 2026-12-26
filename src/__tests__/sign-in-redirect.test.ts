import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { Effect } from "effect";
import { validateSignInRedirect } from "../sign-in-redirect";
import { envForEachTest } from "./live-runner";
import { recordSentry } from "./sentry-recorder";

const sentry = recordSentry();
const captured = sentry.messages;

const redirectOf = (raw: string | undefined): string => Effect.runSync(validateSignInRedirect(raw));

const TRUSTED_ORIGINS = "https://app.taimei-code.com,https://auth.taimei-code.com";

const PASSED = [
  ["ルートの path", "/"],
  ["/account", "/account"],
  ["多階層の path", "/account/security"],
  ["query を持つ招待の受諾の path", "/auth/signup/company?invitation_token=abcDEF-123"],
  ["trusted origin の URL", "https://app.taimei-code.com/dashboard?tab=1"],
] as const;

const REJECTED_PATHS = [
  ["protocol 相対の //", "//evil.com/"],
  ["backslash の path", "/\\evil.com"],
  ["2 連の backslash", "/\\\\evil.com"],
  ["encode 済みの slash", "/%2fevil.com"],
  ["encode 済みの slash (大文字)", "/%2Fevil.com"],
  ["encode 済みの backslash", "/%5cevil.com"],
  ["encode 済みの backslash (大文字)", "/%5Cevil.com"],
  ["CRLF の混入", "/account\r\nSet-Cookie: a=b"],
  ["空白の混入", "/account /evil"],
  ["tab の混入", "/account\t/evil"],
  ["fragment を持つ path", "/account#frag"],
  ["query と fragment を持つ path", "/account?next=%2F&x=1#frag"],
] as const;

const REJECTED_URLS = [
  ["fragment を持つ trusted origin の URL", "https://app.taimei-code.com/#token=xxx"],
  ["subdomain の前置の攻撃", "https://evil-app.taimei-code.com/"],
  ["subdomain の後置の攻撃", "https://app.taimei-code.com.evil.com/"],
  ["apex の host", "https://taimei-code.com/"],
  ["userinfo で host を偽る攻撃", "https://app.taimei-code.com@evil.com/"],
  ["password を持つ trusted な host", "https://user:pass@app.taimei-code.com/"],
  ["Cyrillic の homograph", "https://\u0430pp.taimei-code.com/"],
  ["punycode の偽装", "https://xn--app-2eb.taimei-code.com/"],
  ["port の違い", "https://app.taimei-code.com:8443/"],
  ["http の scheme", "http://app.taimei-code.com/"],
  ["javascript: の URL", "javascript:alert(1)"],
  ["data: の URL", "data:text/html,<script>alert(1)</script>"],
  ["file: の URL", "file:///etc/passwd"],
  ["ftp: の URL", "ftp://app.taimei-code.com/"],
  ["IPv4 の loopback", "https://127.0.0.1/"],
  ["IPv6 の loopback", "https://[::1]/"],
  ["scheme の無い host", "app.taimei-code.com/"],
  ["URL でない文字列", "not-a-url"],
  ["空白だけ", "   "],
] as const;

describe("validateSignInRedirect", () => {
  envForEachTest({ AUTH_TRUSTED_ORIGINS: TRUSTED_ORIGINS });

  test.each(PASSED)("%s は同じ文字列のまま返し、記録しない", (_, url) => {
    expect(redirectOf(url)).toBe(url);
    expect(captured).toEqual([]);
  });

  test.each([
    ["大文字の host", "https://APP.TAIMEI-CODE.COM/dashboard"],
    [
      "// の無い scheme (browser は auth ホストの path と読む)",
      "https:app.taimei-code.com/dashboard",
    ],
  ])("%s は、検査で読んだ URL の綴りで返す", (_, url) => {
    expect(redirectOf(url)).toBe("https://app.taimei-code.com/dashboard");
    expect(captured).toEqual([]);
  });

  test.each([
    ...REJECTED_PATHS.map(([name, url]) => [name, url, "not_a_same_origin_path"] as const),
    ...REJECTED_URLS.map(([name, url]) => [name, url, "origin_not_trusted"] as const),
  ])("%s は /account に置き換え、理由を 1 件記録する", (_, url, reason) => {
    expect(redirectOf(url)).toBe("/account");
    expect(captured.map((c) => c.context?.tags?.reason)).toEqual([reason]);
  });

  test("置き換えた時は、拒んだ値を持つ warning を Sentry に残す", () => {
    expect(redirectOf("https://evil.com/steal")).toBe("/account");

    expect(captured).toEqual([
      {
        message: "sign-in: redirect rejected",
        context: {
          level: "warning",
          tags: { component: "sign-in-redirect-guard", reason: "origin_not_trusted" },
          extra: { rejected: "https://evil.com/steal" },
        },
      },
    ]);
  });

  test("未指定か空なら /account を返し、記録しない", () => {
    expect([redirectOf(undefined), redirectOf("")]).toEqual(["/account", "/account"]);
    expect(captured).toEqual([]);
  });

  test("wildcard の trusted origin は展開せず配下の origin を置き換え、相対 path はそのまま通す", () => {
    process.env.AUTH_TRUSTED_ORIGINS = "https://*.taimei-code.com";

    expect(redirectOf("https://app.taimei-code.com/dashboard")).toBe("/account");
    expect(redirectOf("/account/security")).toBe("/account/security");
    expect(captured.map((c) => c.context?.tags?.reason)).toEqual(["origin_not_trusted"]);
  });

  test("通す相対 path は better-auth の callbackURL の判定も通る (better-auth は判定の関数を公開しないので、より狭い判定を自分で持つ)", async () => {
    const reference = betterAuth({
      baseURL: "https://auth.taimei-code.com",
      secret: "redirect-guard-reference-secret-0123456789",
      trustedOrigins: TRUSTED_ORIGINS.split(","),
    });
    const context = await reference.$context;
    const relative = [...PASSED, ...REJECTED_PATHS].filter(([, url]) => url.startsWith("/"));

    const passedOnlyByGuard = relative.filter(
      ([, url]) =>
        redirectOf(url) === url && !context.isTrustedOrigin(url, { allowRelativePaths: true }),
    );

    expect(relative.length).toBeGreaterThan(5);
    expect(passedOnlyByGuard.map(([name]) => name)).toEqual([]);
  });
});
