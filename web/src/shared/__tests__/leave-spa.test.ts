import { afterEach, describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";

import { SignInParams } from "@core/sign-in-params";

import {
  companySignupUrlReturningTo,
  leaveSpaAfterAccountDeleted,
  leaveSpaTo,
  leaveSpaToCompanySignup,
  leaveSpaToSignIn,
  signInUrlAfterSignOut,
} from "../leave-spa";

const ORIGIN = "http://auth.taimei-code.localhost:3100";
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

const stubWindow = (path: { pathname: string; search?: string; hash?: string }) => {
  const replaced: string[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      location: {
        origin: ORIGIN,
        pathname: path.pathname,
        search: path.search ?? "",
        hash: path.hash ?? "",
        replace: (url: string) => {
          replaced.push(url);
        },
      },
    },
  });
  return replaced;
};

describe("leaveSpaTo", () => {
  test("履歴を積まずに document ごと移る", () => {
    const replaced = stubWindow({ pathname: "/auth/mfa" });

    leaveSpaTo("https://app.taimei-code.com/dashboard");

    expect(replaced).toEqual(["https://app.taimei-code.com/dashboard"]);
  });

  test("退会の後に取り直しが 401 を返しても、退会の後の遷移先を上書きしない", () => {
    const replaced = stubWindow({ pathname: "/account/companies" });

    leaveSpaAfterAccountDeleted();
    leaveSpaToSignIn();

    expect(replaced).toEqual([signInUrlAfterSignOut()]);
  });
});

describe("leaveSpaToSignIn", () => {
  test("末尾の / がある /auth/ へ移り、server の session-aware redirect を通す。戻り先は今の path・search・hash", () => {
    const replaced = stubWindow({
      pathname: "/account/members",
      search: "?redirect_target=x",
      hash: "#top",
    });

    leaveSpaToSignIn();

    expect(replaced).toHaveLength(1);
    const url = new URL(replaced[0] ?? "", ORIGIN);
    expect(url.pathname).toBe("/auth/");
    expect(url.searchParams.get("service_name")).toBe("accounts");
    expect(url.searchParams.get("redirect_url")).toBe(
      `${ORIGIN}/account/members?redirect_target=x#top`,
    );
  });
});

describe("signInUrlAfterSignOut", () => {
  test("末尾の / が無い /auth を返し、ログアウトの後に server の redirect を通らない", () => {
    stubWindow({ pathname: "/account" });

    const url = new URL(signInUrlAfterSignOut(), ORIGIN);

    expect(url.pathname).toBe("/auth");
    expect(url.searchParams.get("service_name")).toBe("accounts");
    expect(url.searchParams.get("redirect_url")).toBe(`${ORIGIN}/account`);
  });

  test("遷移先の query は sign-in の query の検査を通る (欠けると SignIn が invalid_redirect_url の画面へ移す)", () => {
    stubWindow({ pathname: "/account" });

    const url = new URL(signInUrlAfterSignOut(), ORIGIN);

    expect(
      Option.isSome(Schema.decodeUnknownOption(SignInParams)(Object.fromEntries(url.searchParams))),
    ).toBe(true);
  });
});

describe("companySignupUrlReturningTo", () => {
  test("事業所の登録へ移り、今の URL の search は登録の後の redirect_url にそのまま残る", () => {
    stubWindow({ pathname: "/" });
    const href =
      "/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2Fdashboard";

    const target = new URL(companySignupUrlReturningTo(href), ORIGIN);
    const returnTo = new URL(target.searchParams.get("redirect_url") ?? "");

    expect(target.pathname).toBe("/auth/signup/company");
    expect(target.searchParams.get("service_name")).toBe("accounts");
    expect(returnTo.origin).toBe(ORIGIN);
    expect(returnTo.pathname).toBe("/auth/signup/accept-invitation");
    expect(Object.fromEntries(returnTo.searchParams)).toEqual({
      invitation_token: "tok",
      service_name: "taimei",
      redirect_url: "https://app.taimei-code.com/dashboard",
    });
  });
});

describe("leaveSpaToCompanySignup", () => {
  test("履歴を置き換えて事業所の登録へ移り、戻り先は今の path・search・hash", () => {
    const replaced = stubWindow({ pathname: "/account/sessions", search: "?a=1", hash: "#top" });

    leaveSpaToCompanySignup();

    expect(replaced).toHaveLength(1);
    const url = new URL(replaced[0] ?? "", ORIGIN);
    expect(url.pathname).toBe("/auth/signup/company");
    expect(url.searchParams.get("service_name")).toBe("accounts");
    expect(url.searchParams.get("redirect_url")).toBe(`${ORIGIN}/account/sessions?a=1#top`);
  });
});
