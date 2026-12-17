import { describe, expect, test } from "bun:test";
import { sessionCookieOf } from "../session-cookie";

const SESSION = "__Secure-better-auth.session_token";
const UNPREFIXED = "better-auth.session_token";

const sessionCookieIn = (cookie: string) => sessionCookieOf(new Headers({ cookie }));

describe("sessionCookieOf は request の cookie header から session cookie の値を読む", () => {
  test("先頭、中間、末尾のどの位置にあっても読む", () => {
    expect(sessionCookieIn(`${SESSION}=tok-1; foo=bar`)).toBe("tok-1");
    expect(sessionCookieIn(`foo=bar; ${SESSION}=tok-2; baz=qux`)).toBe("tok-2");
    expect(sessionCookieIn(`foo=bar; ${SESSION}=tok-3`)).toBe("tok-3");
  });

  test("__Secure- の無い名前の cookie が先にあっても、__Secure- の付いた cookie の値を返す", () => {
    expect(sessionCookieIn(`${UNPREFIXED}=tok-planted; ${SESSION}=tok-secure`)).toBe("tok-secure");
  });

  test("__Secure- の無い名前の cookie は、Secure でない origin や隣の subdomain から書けるので読まない", () => {
    expect(sessionCookieIn(`${UNPREFIXED}=tok-planted`)).toBeUndefined();
  });

  test("cookie header が無い時と、session cookie が無い時は undefined", () => {
    expect(sessionCookieOf(new Headers())).toBeUndefined();
    expect(sessionCookieIn("foo=bar; baz=qux")).toBeUndefined();
  });

  test("値が空の session cookie は、無いとして扱う", () => {
    expect(sessionCookieIn(`${SESSION}=`)).toBeUndefined();
    expect(sessionCookieIn(`foo=bar; ${SESSION}=  ; baz=qux`)).toBeUndefined();
  });

  test("値の前後の空白を除く", () => {
    expect(sessionCookieIn(`${SESSION}=  spaced  `)).toBe("spaced");
  });

  test("値に = を含んでも、最初の = の後ろをすべて返す", () => {
    expect(sessionCookieIn(`${SESSION}=tok=abc=def`)).toBe("tok=abc=def");
  });

  test("percent-encoded な値を decode しない", () => {
    expect(sessionCookieIn(`${SESSION}=abc%2Bdef%3D`)).toBe("abc%2Bdef%3D");
  });
});
