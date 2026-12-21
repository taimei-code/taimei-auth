import { describe, expect, test } from "bun:test";
import {
  AUTH_ERROR_REASONS,
  buildAuthErrorUrl,
  buildAuthLoginUrl,
  buildCompanySignupUrl,
} from "@taimei-code/auth-client";
import { Option, Schema } from "effect";

import { type SignInPurpose, SignInSearch } from "@core/sign-in-params";

import { AuthRoute } from "../auth/route";
import { authRouteAt } from "./auth-app-play";

const ORIGIN = "https://auth.taimei-code.com";
const ALLOWED_REDIRECT = `${ORIGIN}/account`;
const EVIL = encodeURIComponent("https://evil.example.com/");
const fromTaimei = {
  authBaseUrl: ORIGIN,
  service: "taimei",
  returnTo: "https://app.taimei-code.com/",
};
const redirectOfLength = (length: number) => {
  const base = `${ALLOWED_REDIRECT}?p=`;
  return base + "a".repeat(length - base.length);
};

const PINNED_ROUTES: ReadonlyArray<readonly [string, AuthRoute]> = [
  [
    `/auth/signup/accept-invitation?invitation_token=tok`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: "tok" } }),
  ],
  [
    `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei&redirect_url=${EVIL}`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: "tok" } }),
  ],
  [
    `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: "tok" } }),
  ],
  [
    `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei&redirect_url=${encodeURIComponent("https://app.taimei-code.com/dashboard")}`,
    AuthRoute.AcceptInvitation({
      search: {
        invitation_token: "tok",
        service_name: "taimei",
        redirect_url: "https://app.taimei-code.com/dashboard",
      },
    }),
  ],
  [
    `/auth/signup/accept-invitation`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: undefined } }),
  ],
  [
    `/auth/signup/accept-invitation/`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: undefined } }),
  ],
  [
    `/auth/signup/accept-invitation?invitation_token=a&invitation_token=b`,
    AuthRoute.AcceptInvitation({ search: { invitation_token: "b" } }),
  ],
  [
    `/auth/signup/accept-invitation?invitation_token=tok&service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    AuthRoute.AcceptInvitation({
      search: { invitation_token: "tok", service_name: "accounts", redirect_url: ALLOWED_REDIRECT },
    }),
  ],
  [
    `/auth?service_name=accounts&service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    AuthRoute.SignIn({ search: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT } }),
  ],
  [
    `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}&error=signin_failed`,
    AuthRoute.SignIn({ search: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT } }),
  ],
  [
    `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(redirectOfLength(2048))}`,
    AuthRoute.SignIn({
      search: { service_name: "accounts", redirect_url: redirectOfLength(2048) },
    }),
  ],
  [`/auth/?service_name=accounts&redirect_url=${EVIL}`, AuthRoute.RejectedSignInParams()],
  [
    `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(redirectOfLength(2049))}`,
    AuthRoute.RejectedSignInParams(),
  ],
  [`/auth/?service_name=accounts&redirect_url=`, AuthRoute.RejectedSignInParams()],
  [
    `/auth/?service_name=nazo&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    AuthRoute.RejectedSignInParams(),
  ],
  [`/auth`, AuthRoute.RejectedSignInParams()],
  [
    `/auth/signup?service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}&invitation_token=inv`,
    AuthRoute.SignUp({
      search: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT, invitation_token: "inv" },
    }),
  ],
  [`/auth/signup?service_name=accounts&redirect_url=${EVIL}`, AuthRoute.RejectedSignInParams()],
  [
    `/auth/signup/company`,
    AuthRoute.SignUpCompany({ search: { service_name: "accounts", redirect_url: "/account" } }),
  ],
  [
    `/auth/signup/company?service_name=taimei&redirect_url=${EVIL}`,
    AuthRoute.SignUpCompany({ search: { service_name: "accounts", redirect_url: "/account" } }),
  ],
  [
    `/auth/signup/company?service_name=taimei&redirect_url=${encodeURIComponent("https://app.taimei-code.com/")}&invitation_token=`,
    AuthRoute.SignUpCompany({ search: { service_name: "accounts", redirect_url: "/account" } }),
  ],
  [
    `/auth/signup/company?service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    AuthRoute.SignUpCompany({
      search: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT },
    }),
  ],
  [
    `/auth/reauthenticate?redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    AuthRoute.Reauthenticate({ search: { redirect_url: ALLOWED_REDIRECT } }),
  ],
  [`/auth/reauthenticate?redirect_url=${EVIL}`, AuthRoute.RejectedSignInParams()],
  [`/auth/mfa`, AuthRoute.MfaChallenge()],
  [`/auth/error`, AuthRoute.Error({ search: { reason: Option.none() } })],
  [`/auth/error/`, AuthRoute.Error({ search: { reason: Option.none() } })],
  [
    `/auth/error?reason=invalid_redirect_url`,
    AuthRoute.Error({ search: { reason: Option.some("invalid_redirect_url") } }),
  ],
  [`/auth/error?reason=bogus`, AuthRoute.Error({ search: { reason: Option.none() } })],
  [
    `/auth/error?reason=signin_failed&reason=signup_already_completed`,
    AuthRoute.Error({ search: { reason: Option.some("signup_already_completed") } }),
  ],
  [
    `/auth/error?reason=bogus&reason=signin_failed`,
    AuthRoute.Error({ search: { reason: Option.some("signin_failed") } }),
  ],
  [
    `/auth/error?reason=signin_failed&reason=bogus`,
    AuthRoute.Error({ search: { reason: Option.none() } }),
  ],
  [`/auth/unknown`, AuthRoute.NotFound({ params: { "*": "auth/unknown" } })],
  [`/account`, AuthRoute.NotFound({ params: { "*": "account" } })],
];

const encodeSignInSearch = Schema.encodeSync(SignInSearch);

describe("/auth の route は、URL を決まった tag と値に parse する", () => {
  test.each(PINNED_ROUTES)("%s", (url, route) => {
    expect(authRouteAt(url)).toEqual(route);
  });
});

const SIGN_IN_HREFS: ReadonlyArray<readonly [SignInPurpose, string, string]> = [
  [
    {
      type: "Ordinary",
      target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
    },
    "/auth?service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2F",
    "/auth/signup?service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2F",
  ],
  [
    {
      type: "Ordinary",
      target: { service_name: "accounts", redirect_url: `${ALLOWED_REDIRECT}?q=a b+c&d=日本` },
      sign_up_url: `${ORIGIN}/auth/signup`,
    },
    "/auth?service_name=accounts&redirect_url=https%3A%2F%2Fauth.taimei-code.com%2Faccount%3Fq%3Da+b%2Bc%26d%3D%E6%97%A5%E6%9C%AC&sign_up_url=https%3A%2F%2Fauth.taimei-code.com%2Fauth%2Fsignup",
    "/auth/signup?service_name=accounts&redirect_url=https%3A%2F%2Fauth.taimei-code.com%2Faccount%3Fq%3Da+b%2Bc%26d%3D%E6%97%A5%E6%9C%AC&sign_up_url=https%3A%2F%2Fauth.taimei-code.com%2Fauth%2Fsignup",
  ],
  [
    {
      type: "AcceptingInvitation",
      target: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT },
      invitation_token: "tok/+=",
    },
    "/auth?service_name=accounts&redirect_url=https%3A%2F%2Fauth.taimei-code.com%2Faccount&invitation_token=tok%2F%2B%3D",
    "/auth/signup?service_name=accounts&redirect_url=https%3A%2F%2Fauth.taimei-code.com%2Faccount&invitation_token=tok%2F%2B%3D",
  ],
];

describe("route から作る href は、決まった文字列になる", () => {
  test.each(SIGN_IN_HREFS)("ログインと新規登録の画面: %o", (purpose, signInHref, signUpHref) => {
    const search = encodeSignInSearch({ purpose });
    expect(AuthRoute.SignIn.href({ search })).toBe(signInHref);
    expect(AuthRoute.SignUp.href({ search })).toBe(signUpHref);
  });

  test.each([
    [Option.none(), "/auth/error"],
    ...[...AUTH_ERROR_REASONS, "invalid_redirect_url" as const].map(
      (reason) => [Option.some(reason), `/auth/error?reason=${reason}`] as const,
    ),
  ])("エラーの画面: %o", (reason, href) => {
    expect(AuthRoute.Error.href({ search: { reason } })).toBe(href);
  });
});

describe("redirect で検査する route の URL は、Router が print で 1 度置き換えた後は変わらない (置き換えが繰り返されない)", () => {
  test.each([
    buildAuthLoginUrl(fromTaimei),
    buildCompanySignupUrl(fromTaimei),
    ...AUTH_ERROR_REASONS.map((reason) => buildAuthErrorUrl({ authBaseUrl: ORIGIN, reason })),
    `${ORIGIN}/auth/reauthenticate?redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
    `${ORIGIN}/auth/signup/accept-invitation?invitation_token=tok&service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  ])("%s", (url) => {
    const replaced = AuthRoute.print(authRouteAt(url.replace(ORIGIN, "")));
    expect(AuthRoute.print(authRouteAt(replaced))).toBe(replaced);
    expect(authRouteAt(replaced)).toEqual(authRouteAt(url.replace(ORIGIN, "")));
  });
});
