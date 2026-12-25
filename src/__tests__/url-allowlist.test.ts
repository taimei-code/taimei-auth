import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { validateRedirectUrl } from "../url-allowlist";
import { decodeJson } from "./config-invariant-helpers";
import { REPO_ROOT } from "./source-scan";

describe("validateRedirectUrl", () => {
  test.each([
    ["ルート", "https://app.taimei-code.com/"],
    ["path", "https://app.taimei-code.com/dashboard"],
    ["query", "https://app.taimei-code.com/?foo=1"],
    ["fragment", "https://app.taimei-code.com/#token=xxx"],
    ["port 443", "https://app.taimei-code.com:443/"],
    ["末尾の dot", "https://app.taimei-code.com./"],
    ["大文字の host (URL parser が小文字にする)", "https://APP.TAIMEI-CODE.COM/"],
  ])("taimei の正規の URL (%s) は許す", (_, url) => {
    expect(validateRedirectUrl(url, "taimei")).toBe(true);
  });

  test.each([
    ["punycode の偽装", "https://xn--app-2eb.taimei-code.com/"],
    ["Cyrillic の homograph", "https://\u0430pp.taimei-code.com/"],
    ["Greek の homograph", "https://a\u03BFp.taimei-code.com/"],
    ["accent 付きの Latin", "https://\u00E0pp.taimei-code.com/"],
    ["IPv6 の loopback", "https://[::1]/"],
    ["IPv4 の loopback", "https://127.0.0.1/"],
    ["IPv4-mapped の IPv6", "https://[::ffff:127.0.0.1]/"],
    ["userinfo で host を偽る攻撃", "https://app.taimei-code.com@evil.com/"],
    ["password を持つ正規の host", "https://user:pass@app.taimei-code.com/"],
    ["javascript: の URL", "javascript:alert(1)"],
    ["data: の URL", "data:text/html,<script>alert(1)</script>"],
    ["file: の URL", "file:///etc/passwd"],
    ["ftp: の URL", "ftp://app.taimei-code.com/"],
    ["subdomain の前置の攻撃", "https://evil-app.taimei-code.com/"],
    ["subdomain の後置の攻撃", "https://app.taimei-code.com.evil.com/"],
    ["他の service の host", "https://payroll.taimei-code.com/"],
    ["apex の host", "https://taimei-code.com/"],
    ["protocol 相対の //", "//evil.com/"],
    ["protocol 相対の正規の host", "//app.taimei-code.com/"],
    ["%2E で dot を符号化した host", "https://app.taimei-code.com%2Eevil.com/"],
    ["空白の混入", "https://app.taimei-code.com .evil.com/"],
    ["dot の抜けた host", "https://apptaimei-code.com/"],
    ["空文字列", ""],
    ["空白だけ", "   "],
    ["URL でない文字列", "not-a-url"],
    ["scheme の無い host", "app.taimei-code.com/"],
  ])("%s は拒む", (_, url) => {
    expect(validateRedirectUrl(url, "taimei")).toBe(false);
  });

  test.each([
    ["auth の host は許す", "https://auth.taimei-code.com/account", true],
    ["app の host は拒む", "https://app.taimei-code.com/", false],
    ["本番以外は http の localhost を許す", "http://localhost:3100/account", true],
    ["本番以外は .localhost を許す", "http://auth.taimei-code.localhost:3100/account", true],
    ["本番以外でも .local は拒む", "http://auth.taimei-code.local:3100/", false],
    ["localhost の後置は拒む", "http://localhost.evil.com/", false],
    ["localhost の前置は拒む", "http://evil-localhost/", false],
  ])("accounts は、%s", (_, url, allowed) => {
    expect(validateRedirectUrl(url, "accounts")).toBe(allowed);
  });
});

const CHECK_SCRIPT = `
import { validateRedirectUrl } from "./src/url-allowlist";
const cases = [
  ["https://app.taimei-code.com/", "taimei"],
  ["https://auth.taimei-code.com/account", "accounts"],
  ["http://auth.taimei-code.localhost:3100/account", "accounts"],
  ["http://localhost:3100/account", "accounts"],
  ["http://auth.taimei-code.com/account", "accounts"],
  ["http://app.taimei-code.com/", "taimei"],
];
console.log(JSON.stringify(cases.filter(([url, service]) => validateRedirectUrl(url, service)).map(([url]) => url)));
`;

describe("本番の redirect 先の定数 (bun test は preload で本番以外の値に差し替えるので、preload の無い子 process で読む)", () => {
  test("https の本番の host だけを許し、手元の host と http は拒む", () => {
    const proc = Bun.spawnSync(["bun", "-e", CHECK_SCRIPT], { cwd: REPO_ROOT, env: process.env });

    expect(proc.exitCode).toBe(0);
    const allowed = proc.stdout.toString().trim().split("\n").at(-1) ?? "";
    expect(decodeJson(Schema.Array(Schema.String), allowed)).toEqual([
      "https://app.taimei-code.com/",
      "https://auth.taimei-code.com/account",
    ]);
  });
});
