import { describe, expect, test } from "bun:test";
import { sessionCookieOf } from "../session-cookie";

const SESSION = "__Secure-better-auth.session_token";
const UNPREFIXED = "better-auth.session_token";

describe("sessionCookieOf は request の cookie header から session cookie の値を読む", () => {
  test.each([
    ["先頭にあっても読む", `${SESSION}=tok-1; foo=bar`, "tok-1"],
    ["中間にあっても読む", `foo=bar; ${SESSION}=tok-2; baz=qux`, "tok-2"],
    ["末尾にあっても読む", `foo=bar; ${SESSION}=tok-3`, "tok-3"],
    [
      "__Secure- の無い名前が先にあっても、付いた方を返す",
      `${UNPREFIXED}=planted; ${SESSION}=secure`,
      "secure",
    ],
    [
      "__Secure- の無い名前は、Secure でない origin や隣の subdomain から書けるので読まない",
      `${UNPREFIXED}=planted`,
      undefined,
    ],
    ["session cookie が無ければ undefined", "foo=bar; baz=qux", undefined],
    ["値が空なら無いとして扱う", `${SESSION}=`, undefined],
    ["値が空白だけでも無いとして扱う", `foo=bar; ${SESSION}=  ; baz=qux`, undefined],
    ["値の前後の空白を除く", `${SESSION}=  spaced  `, "spaced"],
    ["値に = を含んでも、最初の = の後ろをすべて返す", `${SESSION}=tok=abc=def`, "tok=abc=def"],
    ["percent-encoded な値を decode しない", `${SESSION}=abc%2Bdef%3D`, "abc%2Bdef%3D"],
  ])("%s", (_, cookie, value) => {
    expect(sessionCookieOf(new Headers({ cookie }))).toBe(value);
  });

  test("cookie header が無い時は undefined", () => {
    expect(sessionCookieOf(new Headers())).toBeUndefined();
  });
});
