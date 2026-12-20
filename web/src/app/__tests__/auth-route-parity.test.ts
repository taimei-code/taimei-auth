import { describe, expect, test } from "bun:test";
import {
  AUTH_ERROR_REASONS,
  buildAuthErrorUrl,
  buildAuthLoginUrl,
  buildCompanySignupUrl,
} from "@taimei-code/auth-client";
import { Option, Schema } from "effect";
import { fromString } from "foldkit/url";

import { type SignInPurpose, SignInSearch } from "@core/sign-in-params";

import { redirectUrlAfterAccept } from "../../invitation/redirect-target";
import {
  AuthRoute as FoldkitAuthRoute,
  errorRouter,
  signInRouter,
  signUpRouter,
  urlToAuthRoute,
} from "../auth/foldkit/route";
import { AuthRoute } from "../auth/route";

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

const URLS = [
  `/auth/signup/accept-invitation?invitation_token=tok`,
  `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei&redirect_url=${EVIL}`,
  `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei`,
  `/auth/signup/accept-invitation?invitation_token=tok&service_name=taimei&redirect_url=${encodeURIComponent("https://app.taimei-code.com/dashboard")}`,
  `/auth/signup/accept-invitation`,
  `/auth/signup/accept-invitation/`,
  `/auth/signup/accept-invitation?invitation_token=a&invitation_token=b`,
  `/auth/signup/accept-invitation?invitation_token=tok&service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  `/auth?service_name=accounts&service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}&error=signin_failed`,
  `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(redirectOfLength(2048))}`,
  `/auth/?service_name=accounts&redirect_url=${EVIL}`,
  `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(redirectOfLength(2049))}`,
  `/auth/?service_name=accounts&redirect_url=`,
  `/auth/?service_name=nazo&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  `/auth`,
  `/auth/signup?service_name=accounts&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}&invitation_token=inv`,
  `/auth/signup?service_name=accounts&redirect_url=${EVIL}`,
  `/auth/signup/company`,
  `/auth/signup/company?service_name=taimei&redirect_url=${EVIL}`,
  `/auth/signup/company?service_name=taimei&redirect_url=${encodeURIComponent("https://app.taimei-code.com/")}&invitation_token=`,
  `/auth/signup/company?service_name=accounts&redirect_url=${EVIL}&redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  `/auth/reauthenticate?redirect_url=${encodeURIComponent(ALLOWED_REDIRECT)}`,
  `/auth/reauthenticate?redirect_url=${EVIL}`,
  `/auth/mfa`,
  `/auth/error`,
  `/auth/error/`,
  `/auth/error?reason=invalid_redirect_url`,
  `/auth/error?reason=bogus`,
  `/auth/error?reason=signin_failed&reason=signup_already_completed`,
  `/auth/error?reason=bogus&reason=signin_failed`,
  `/auth/error?reason=signin_failed&reason=bogus`,
  `/auth/unknown`,
  `/account`,
  ...AUTH_ERROR_REASONS.map((reason) => buildAuthErrorUrl({ authBaseUrl: ORIGIN, reason })),
  buildAuthLoginUrl(fromTaimei),
  buildCompanySignupUrl(fromTaimei),
].map((url) => url.replace(ORIGIN, ""));

const decodeSignInSearch = Schema.decodeSync(SignInSearch);
const encodeSignInSearch = Schema.encodeSync(SignInSearch);

const asFoldkitRoute = (route: AuthRoute): FoldkitAuthRoute =>
  AuthRoute.match(route, {
    SignIn: ({ search }) => FoldkitAuthRoute.SignIn(decodeSignInSearch(search)),
    SignUp: ({ search }) => FoldkitAuthRoute.SignUp(decodeSignInSearch(search)),
    SignUpCompany: ({ search }) => FoldkitAuthRoute.SignUpCompany(search),
    Reauthenticate: ({ search }) => FoldkitAuthRoute.Reauthenticate(search),
    AcceptInvitation: ({ search }) =>
      FoldkitAuthRoute.AcceptInvitation({
        invitation_token: search.invitation_token,
        redirect_url: redirectUrlAfterAccept(search),
      }),
    RejectedSignInParams: () => FoldkitAuthRoute.RejectedSignInParams(),
    MfaChallenge: () => FoldkitAuthRoute.MfaChallenge(),
    Error: ({ search }) => FoldkitAuthRoute.Error(search),
    NotFound: ({ params }) => FoldkitAuthRoute.NotFound({ path: `/${params["*"]}` }),
  });

const foldkitRouteOf = (pathAndSearch: string) =>
  urlToAuthRoute(
    Option.getOrThrowWith(
      fromString(`${ORIGIN}${pathAndSearch}`),
      () => new Error("URL として読めない"),
    ),
  );

const newRouteOf = (pathAndSearch: string) =>
  Option.getOrThrowWith(AuthRoute.parse(pathAndSearch), () => new Error("route に当たらない"));

describe("新しい route は、旧い route と同じ URL を同じ tag と同じ値に parse する", () => {
  test.each(URLS)("%s", (url) => {
    expect(asFoldkitRoute(newRouteOf(url))).toEqual(foldkitRouteOf(url));
  });
});

const PURPOSES: Array<SignInPurpose> = [
  {
    type: "Ordinary",
    target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
  },
  {
    type: "Ordinary",
    target: { service_name: "accounts", redirect_url: `${ALLOWED_REDIRECT}?q=a b+c&d=日本` },
    sign_up_url: `${ORIGIN}/auth/signup`,
  },
  {
    type: "AcceptingInvitation",
    target: { service_name: "accounts", redirect_url: ALLOWED_REDIRECT },
    invitation_token: "tok/+=",
  },
];

describe("route から作る href は、旧い router が作る文字列と同じになる", () => {
  test.each(PURPOSES)("ログインと新規登録の画面: %o", (purpose) => {
    const search = encodeSignInSearch({ purpose });
    expect(AuthRoute.SignIn.href({ search })).toBe(signInRouter({ purpose }));
    expect(AuthRoute.SignUp.href({ search })).toBe(signUpRouter({ purpose }));
  });

  test.each([
    Option.none(),
    ...[...AUTH_ERROR_REASONS, "invalid_redirect_url" as const].map(Option.some),
  ])("エラーの画面: %o", (reason) => {
    expect(AuthRoute.Error.href({ search: { reason } })).toBe(errorRouter({ reason }));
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
    const replaced = AuthRoute.print(newRouteOf(url.replace(ORIGIN, "")));
    expect(AuthRoute.print(newRouteOf(replaced))).toBe(replaced);
    expect(newRouteOf(replaced)).toEqual(newRouteOf(url.replace(ORIGIN, "")));
  });
});
