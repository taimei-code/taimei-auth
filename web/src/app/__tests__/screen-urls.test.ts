import { describe, expect, test } from "bun:test";
import {
  AUTH_ERROR_REASONS,
  buildAccountUrl,
  buildAuthErrorUrl,
  buildAuthLoginUrl,
  buildCompanySignupUrl,
  buildMembersUrl,
} from "@taimei-code/auth-client";
import { Option } from "effect";

import { ACCOUNT_PAGE_PATHS } from "@core/account-paths";

import { AccountRoute } from "../account/route";
import { AuthRoute } from "../auth/route";
import { runtimeForPath } from "../runtime-for-path";

const authBaseUrl = "https://auth.taimei-code.com";
const ACCOUNT_URL = `${authBaseUrl}/account`;
const APP_URL = "https://app.taimei-code.com/";
const fromTaimei = { authBaseUrl, service: "taimei", returnTo: APP_URL };
const taimei = { service_name: "taimei", redirect_url: APP_URL } as const;
const accounts = { service_name: "accounts", redirect_url: ACCOUNT_URL } as const;
const toAccount = { service_name: "accounts", redirect_url: "/account" } as const;

const queryOf = (params: Record<string, string>) => new URLSearchParams(params).toString();
const ACCOUNTS = queryOf(accounts);
const EVIL = encodeURIComponent("https://evil.example.com/");
const redirectOfLength = (length: number) => `${ACCOUNT_URL}?p=`.padEnd(length, "a");

const screenAt = (url: string): AccountRoute | AuthRoute | undefined => {
  const { pathname, search } = new URL(url, authBaseUrl);
  const path = `${pathname}${search}`;
  return runtimeForPath(pathname) === "Auth"
    ? Option.getOrUndefined(AuthRoute.parse(path))
    : Option.getOrUndefined(AccountRoute.parse(path));
};

const invited = (search: Partial<typeof accounts | typeof taimei>) =>
  AuthRoute.AcceptInvitation({ search: { invitation_token: "tok", ...search } });
const errorOf = (reason?: (typeof AUTH_ERROR_REASONS)[number] | "invalid_redirect_url") =>
  AuthRoute.Error({ search: { reason: Option.fromUndefinedOr(reason) } });
const rejected = AuthRoute.RejectedSignInParams();
const ACCEPT = "/auth/signup/accept-invitation";

describe("auth-client が組む URL は、画面の route に当たる", () => {
  test.each([
    [buildAuthLoginUrl(fromTaimei), AuthRoute.SignIn({ search: taimei })],
    [buildCompanySignupUrl(fromTaimei), AuthRoute.SignUpCompany({ search: taimei })],
    ...AUTH_ERROR_REASONS.map(
      (reason) => [buildAuthErrorUrl({ authBaseUrl, reason }), errorOf(reason)] as const,
    ),
    [buildAccountUrl({ authBaseUrl }), AccountRoute.Profile()],
    [buildMembersUrl(fromTaimei), AccountRoute.Members({ search: taimei })],
  ])("%s", (url, route) => {
    expect(screenAt(url)).toEqual(route);
  });
});

test.each([...ACCOUNT_PAGE_PATHS])("メールが指す path %s は、実在の画面に当たる", (path) => {
  expect(runtimeForPath(path)).toBe("Account");
  expect(screenAt(path)?._tag).not.toBe("NotFound");
});

describe("/auth の URL は、query を検査して画面と値を決める", () => {
  test.each([
    [`/auth?service_name=accounts&${ACCOUNTS}`, AuthRoute.SignIn({ search: accounts })],
    [`/auth/?${ACCOUNTS}&error=signin_failed`, AuthRoute.SignIn({ search: accounts })],
    [
      `/auth/?${queryOf({ ...accounts, redirect_url: redirectOfLength(2048) })}`,
      AuthRoute.SignIn({ search: { ...accounts, redirect_url: redirectOfLength(2048) } }),
    ],
    [`/auth/?${queryOf({ ...accounts, redirect_url: redirectOfLength(2049) })}`, rejected],
    [`/auth/?service_name=accounts&redirect_url=${EVIL}`, rejected],
    [`/auth/?service_name=accounts&redirect_url=`, rejected],
    [`/auth/?${queryOf({ ...accounts, service_name: "nazo" })}`, rejected],
    [`/auth`, rejected],
    [
      `/auth/signup?${ACCOUNTS}&invitation_token=inv`,
      AuthRoute.SignUp({ search: { ...accounts, invitation_token: "inv" } }),
    ],
    [`/auth/signup?service_name=accounts&redirect_url=${EVIL}`, rejected],
    [`/auth/signup/company`, AuthRoute.SignUpCompany({ search: toAccount })],
    [
      `/auth/signup/company?service_name=taimei&redirect_url=${EVIL}`,
      AuthRoute.SignUpCompany({ search: toAccount }),
    ],
    [
      `/auth/signup/company?${queryOf({ ...taimei, invitation_token: "" })}`,
      AuthRoute.SignUpCompany({ search: toAccount }),
    ],
    [
      `/auth/signup/company?service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ACCOUNT_URL)}`,
      AuthRoute.SignUpCompany({ search: accounts }),
    ],
    [
      `/auth/reauthenticate?redirect_url=${encodeURIComponent(ACCOUNT_URL)}`,
      AuthRoute.Reauthenticate({ search: { redirect_url: ACCOUNT_URL } }),
    ],
    [`/auth/reauthenticate?redirect_url=${EVIL}`, rejected],
    [ACCEPT, AuthRoute.AcceptInvitation()],
    [`${ACCEPT}/`, AuthRoute.AcceptInvitation()],
    [`${ACCEPT}?invitation_token=a&invitation_token=tok`, invited({})],
    [`${ACCEPT}?invitation_token=tok&service_name=taimei`, invited({})],
    [`${ACCEPT}?invitation_token=tok&service_name=taimei&redirect_url=${EVIL}`, invited({})],
    [`${ACCEPT}?invitation_token=tok&${queryOf(taimei)}`, invited(taimei)],
    [
      `${ACCEPT}?invitation_token=tok&service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ACCOUNT_URL)}`,
      invited(accounts),
    ],
    [`/auth/mfa`, AuthRoute.MfaChallenge()],
    [`/auth/error/`, errorOf()],
    [`/auth/error//`, errorOf()],
    [`/auth/error?reason=invalid_redirect_url`, errorOf("invalid_redirect_url")],
    [`/auth/error?reason=bogus`, errorOf()],
    [
      `/auth/error?reason=signin_failed&reason=signup_already_completed`,
      errorOf("signup_already_completed"),
    ],
    [`/auth/error?reason=bogus&reason=signin_failed`, errorOf("signin_failed")],
    [`/auth/error?reason=signin_failed&reason=bogus`, errorOf()],
    [`/auth/unknown`, AuthRoute.NotFound({ params: { "*": "auth/unknown" } })],
    [`/accounting`, AuthRoute.NotFound({ params: { "*": "accounting" } })],
  ])("%s", (url, route) => {
    expect(screenAt(url)).toEqual(route);
  });
});
