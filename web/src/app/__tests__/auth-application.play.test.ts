import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { HtmlHead } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";

import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { playAuthAppAt } from "./auth-app-play";

const SEARCH = new URLSearchParams({
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/",
}).toString();

const REAUTHENTICATION_RETURN = encodeURIComponent("https://auth.taimei-code.com/account");

const INVALID_REDIRECT_ALERT = "不正なリダイレクト URL";

describe("route ごとの document の title", () => {
  test.each([
    { pageName: "ログイン", href: `/auth?${SEARCH}` },
    { pageName: "新規登録", href: `/auth/signup?${SEARCH}` },
    { pageName: "事業所の登録", href: `/auth/signup/company?${SEARCH}` },
    {
      pageName: "もう一度ログイン",
      href: `/auth/reauthenticate?redirect_url=${REAUTHENTICATION_RETURN}`,
    },
    { pageName: "招待の受諾", href: "/auth/signup/accept-invitation?invitation_token=tok" },
    { pageName: "多要素認証 (MFA)", href: "/auth/mfa" },
    { pageName: "エラー", href: "/auth/error?reason=signin_failed" },
    { pageName: "エラー", href: "/auth/no-such-page" },
  ])("$href を開くと、title は「$pageName | taimei-auth」になる", async ({ pageName, href }) => {
    const title = await runOnTestHost(
      playAuthAppAt(href, ({ play }) => Effect.succeed(play.root.head<HtmlHead.HtmlHead>().title)),
    );
    expect(title).toBe(`${pageName} | taimei-auth`);
  });

  test("route が変わると、title も新しい route の名前に替わる", async () => {
    const titles = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ play, router }) =>
        Effect.gen(function* () {
          const before = play.root.head<HtmlHead.HtmlHead>().title;
          yield* router.navigate("/auth/mfa");
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          return [before, play.root.head<HtmlHead.HtmlHead>().title];
        }),
      ),
    );
    expect(titles).toEqual(["エラー | taimei-auth", "多要素認証 (MFA) | taimei-auth"]);
  });
});

describe("sign-in の parameter が不正な時のエラー画面への移動", () => {
  test("RejectedSignInParams の route を開くと、履歴を積まずにエラー画面 (reason=invalid_redirect_url) へ移る", async () => {
    const opened = await runOnTestHost(
      playAuthAppAt("/auth", ({ play, history }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          return { entries: history.entries(), loaded: history.loaded() };
        }),
      ),
    );
    expect(opened).toEqual({
      entries: ["/auth/error?reason=invalid_redirect_url"],
      loaded: [],
    });
  });

  test("エラー画面の alert は不正なリダイレクト URL を伝える", async () => {
    await runOnTestHost(
      playAuthAppAt("/auth", ({ play }) =>
        play.expect(HtmlLocator.role("alert")).toHaveText(new RegExp(INVALID_REDIRECT_ALERT)),
      ),
    );
  });

  test("別の route から RejectedSignInParams へ移っても、移った分の 1 件を置き換えるだけで履歴を増やさない", async () => {
    const entries = await runOnTestHost(
      playAuthAppAt("/auth/mfa", ({ play, history, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("/auth");
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText(new RegExp(INVALID_REDIRECT_ALERT));
          return history.entries();
        }),
      ),
    );
    expect(entries).toEqual(["/auth/mfa", "/auth/error?reason=invalid_redirect_url"]);
  });
});
