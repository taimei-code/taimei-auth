import { afterEach, describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";

import { SignInParams } from "@core/sign-in-params";

import {
  companySignupUrlReturningTo,
  leaveSpaAfterAccountDeleted,
  leaveSpaTo,
  leaveSpaToCompanySignup,
  leaveSpaToReauthentication,
  leaveSpaToSignIn,
  signInUrlAfterSignOut,
} from "../leave-spa";

const ORIGIN = "http://auth.taimei-code.localhost:3100";
const AFTER_SIGN_OUT =
  "/auth?service_name=accounts&redirect_url=http%3A%2F%2Fauth.taimei-code.localhost%3A3100%2Faccount";
const HERE = { pathname: "/account/sessions", search: "?a=1", hash: "#top" };
const RETURNING_HERE =
  "service_name=accounts&redirect_url=http%3A%2F%2Fauth.taimei-code.localhost%3A3100%2Faccount%2Fsessions%3Fa%3D1%23top";

const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

const stubWindow = () => {
  const replaced: Array<string> = [];
  const replace = (url: string) => replaced.push(url);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { location: { origin: ORIGIN, ...HERE, replace } },
  });
  return replaced;
};

describe("SPA から document ごと離れる", () => {
  test.each([
    ["指定の URL へ", () => leaveSpaTo("https://app.example.com/"), "https://app.example.com/"],
    ["session-aware な redirect を通る /auth/ へ", leaveSpaToSignIn, `/auth/?${RETURNING_HERE}`],
    ["事業所の登録へ", leaveSpaToCompanySignup, `/auth/signup/company?${RETURNING_HERE}`],
    ["再認証へ", leaveSpaToReauthentication, `/auth/reauthenticate?${RETURNING_HERE}`],
    ["退会の後は redirect を通らない /auth へ", leaveSpaAfterAccountDeleted, AFTER_SIGN_OUT],
  ])("%s、履歴を積まずに移り、戻り先を持つ", (_, leave, url) => {
    const replaced = stubWindow();
    leave();
    expect(replaced).toEqual([url]);
  });

  test("退会の後に取り直しが 401 を返しても、退会の後の遷移先を上書きしない", () => {
    const replaced = stubWindow();
    leaveSpaAfterAccountDeleted();
    leaveSpaToSignIn();
    expect(replaced).toEqual([AFTER_SIGN_OUT]);
  });

  test("ログアウトの後の URL の query は、sign-in の query の検査を通る", () => {
    stubWindow();
    const params = new URL(signInUrlAfterSignOut(), ORIGIN).searchParams;
    const decoded = Schema.decodeUnknownOption(SignInParams)(Object.fromEntries(params));
    expect(Option.isSome(decoded)).toBe(true);
  });

  test("戻り先が query を持っていても、登録の後の戻り先にそのまま残る", () => {
    stubWindow();
    const href = "/auth/signup/accept-invitation?invitation_token=tok&redirect_url=https%3A%2F%2Fa";
    const signup = new URL(companySignupUrlReturningTo(href), ORIGIN);
    expect(signup.searchParams.get("redirect_url")).toBe(`${ORIGIN}${href}`);
  });
});
