import { describe, expect, test } from "bun:test";
import { buildAccountUrl, buildMembersUrl } from "@taimei-code/auth-client";
import { Option } from "effect";
import { fromString } from "foldkit/url";

import {
  AccountRoute as FoldkitAccountRoute,
  companiesRouter,
  companySettingsRouter,
  connectionsRouter,
  membersRouter,
  profileRouter,
  securityRouter,
  sessionsRouter,
  urlToAccountRoute,
} from "../account/foldkit/route";
import { AccountRoute } from "../account/route";

const ORIGIN = "https://auth.taimei-code.com";
const RETURN_TO = encodeURIComponent("https://app.taimei-code.com/dashboard?x=1&y=日本");
const fromTaimei = {
  authBaseUrl: ORIGIN,
  service: "taimei",
  returnTo: "https://app.taimei-code.com/",
};

const URLS = [
  "/account",
  "/account/",
  "/account/security",
  "/account/sessions/",
  "/account/connections",
  "/account/companies",
  "/account/company-settings?x=1",
  "/account/members",
  `/account/members?service_name=taimei&redirect_url=${RETURN_TO}`,
  "/account/members?service_name=taimei",
  "/account/members?redirect_url=",
  "/account/members?service_name=a&service_name=b&redirect_url=c&redirect_url=d",
  "/account/no-such-page",
  "/account/members/extra",
  buildAccountUrl({ authBaseUrl: ORIGIN }),
  buildMembersUrl(fromTaimei),
].map((url) => url.replace(ORIGIN, ""));

const asFoldkitRoute = (route: AccountRoute): FoldkitAccountRoute =>
  AccountRoute.match(route, {
    Profile: () => FoldkitAccountRoute.Profile(),
    Security: () => FoldkitAccountRoute.Security(),
    Sessions: () => FoldkitAccountRoute.Sessions(),
    Connections: () => FoldkitAccountRoute.Connections(),
    Companies: () => FoldkitAccountRoute.Companies(),
    Members: ({ search }) => FoldkitAccountRoute.Members(search),
    CompanySettings: () => FoldkitAccountRoute.CompanySettings(),
    NotFound: ({ params }) => FoldkitAccountRoute.NotFound({ path: `/account/${params["*"]}` }),
  });

const foldkitRouteOf = (pathAndSearch: string) =>
  urlToAccountRoute(
    Option.getOrThrowWith(
      fromString(`${ORIGIN}${pathAndSearch}`),
      () => new Error("URL として読めない"),
    ),
  );

const newRouteOf = (pathAndSearch: string) =>
  Option.getOrThrowWith(AccountRoute.parse(pathAndSearch), () => new Error("route に当たらない"));

describe("新しい route は、旧い route と同じ URL を同じ tag と同じ値に parse する", () => {
  test.each(URLS)("%s", (url) => {
    expect(asFoldkitRoute(newRouteOf(url))).toEqual(foldkitRouteOf(url));
  });
});

describe("/account の外の path は、旧い route が NotFound に、新しい route は route に当てない (BrowserRouter が横取りせず document を読み込む)", () => {
  test.each(["/auth", "/auth/", "/", "/accountx"])("%s", (url) => {
    expect([foldkitRouteOf(url)._tag, Option.isNone(AccountRoute.parse(url))]).toEqual([
      "NotFound",
      true,
    ]);
  });
});

describe("route から作る href は、旧い router が作る文字列と同じになる", () => {
  test("search を持たない画面", () => {
    expect([
      AccountRoute.Profile.href(),
      AccountRoute.Security.href(),
      AccountRoute.Sessions.href(),
      AccountRoute.Connections.href(),
      AccountRoute.Companies.href(),
      AccountRoute.CompanySettings.href(),
    ]).toEqual([
      profileRouter(),
      securityRouter(),
      sessionsRouter(),
      connectionsRouter(),
      companiesRouter(),
      companySettingsRouter(),
    ]);
  });

  test.each([
    {},
    { service_name: "taimei" },
    { redirect_url: "https://app.taimei-code.com/?q=a b+c&d=日本" },
    { service_name: "a b", redirect_url: "" },
  ])("メンバーの画面: %o", (search) => {
    expect(AccountRoute.Members.href({ search })).toBe(membersRouter(search));
  });
});
