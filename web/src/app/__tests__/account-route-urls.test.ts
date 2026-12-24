import { describe, expect, test } from "bun:test";
import { Option } from "effect";

import { AccountRoute } from "../account/route";

const RETURN_TO = "https://app.taimei-code.com/dashboard?x=1&y=日本";

const PINNED_ROUTES: ReadonlyArray<readonly [string, AccountRoute]> = [
  ["/account", AccountRoute.Profile()],
  ["/account/", AccountRoute.Profile()],
  ["/account/security", AccountRoute.Security()],
  ["/account/sessions/", AccountRoute.Sessions()],
  ["/account/connections", AccountRoute.Connections()],
  ["/account/companies", AccountRoute.Companies()],
  ["/account/company-settings?x=1", AccountRoute.CompanySettings()],
  ["/account/members", AccountRoute.Members({ search: {} })],
  [
    `/account/members?service_name=taimei&redirect_url=${encodeURIComponent(RETURN_TO)}`,
    AccountRoute.Members({ search: { service_name: "taimei", redirect_url: RETURN_TO } }),
  ],
  [
    "/account/members?service_name=taimei",
    AccountRoute.Members({ search: { service_name: "taimei" } }),
  ],
  ["/account/members?redirect_url=", AccountRoute.Members({ search: { redirect_url: "" } })],
  [
    "/account/members?service_name=a&service_name=b&redirect_url=c&redirect_url=d",
    AccountRoute.Members({ search: { service_name: "b", redirect_url: "d" } }),
  ],
  ["/account/no-such-page", AccountRoute.NotFound({ params: { "*": "no-such-page" } })],
  ["/account/members/extra", AccountRoute.NotFound({ params: { "*": "members/extra" } })],
];

describe("/account の route は、URL を決まった tag と値に parse する", () => {
  test.each(PINNED_ROUTES)("%s", (url, route) => {
    expect(Option.getOrThrow(AccountRoute.parse(url))).toEqual(route);
  });
});

describe("/account の外の path は、route に当てない (BrowserRouter が横取りせず document を読み込む)", () => {
  test.each(["/auth", "/auth/", "/", "/accountx"])("%s", (url) => {
    expect(Option.isNone(AccountRoute.parse(url))).toBe(true);
  });
});

describe("route から作る href は、決まった文字列になる", () => {
  test("search を持たない画面", () => {
    expect([
      AccountRoute.Profile.href(),
      AccountRoute.Security.href(),
      AccountRoute.Sessions.href(),
      AccountRoute.Connections.href(),
      AccountRoute.Companies.href(),
      AccountRoute.CompanySettings.href(),
    ]).toEqual([
      "/account",
      "/account/security",
      "/account/sessions",
      "/account/connections",
      "/account/companies",
      "/account/company-settings",
    ]);
  });

  test.each([
    [{}, "/account/members"],
    [{ service_name: "taimei" }, "/account/members?service_name=taimei"],
    [
      { redirect_url: "https://app.taimei-code.com/?q=a b+c&d=日本" },
      "/account/members?redirect_url=https%3A%2F%2Fapp.taimei-code.com%2F%3Fq%3Da+b%2Bc%26d%3D%E6%97%A5%E6%9C%AC",
    ],
    [{ service_name: "a b", redirect_url: "" }, "/account/members?service_name=a+b&redirect_url="],
  ])("メンバーの画面: %o", (search, href) => {
    expect(AccountRoute.Members.href({ search })).toBe(href);
  });
});
