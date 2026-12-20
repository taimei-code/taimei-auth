import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import type { ErrorPageReason } from "../../auth/auth-error-reason";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { externalLinkView } from "../../shared/ui/external-link-view";
import { AuthRoute } from "../auth/route";
import { playAuthAppAt } from "./auth-app-play";

const SAME_ORIGIN_ACCOUNT_PATH = "/account";

const AccountLinkProbe = Html.component({
  name: "AccountLinkProbe",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) => externalLinkView(h, { label: "アカウント", href: SAME_ORIGIN_ACCOUNT_PATH }),
});

describe("エラー画面の application は URL の理由を route に読む", () => {
  test.each<[string, Option.Option<ErrorPageReason>]>([
    ["signin_failed", Option.some("signin_failed")],
    ["invalid_redirect_url", Option.some("invalid_redirect_url")],
    ["bogus", Option.none()],
  ])("reason=%s を開くと、その理由の route になる", async (reason, maybeReason) => {
    const route = await runOnTestHost(
      playAuthAppAt(`/auth/error?reason=${reason}`, ({ play }) =>
        Effect.succeed(play.root.model()?.route),
      ),
    );
    expect(route).toEqual(AuthRoute.Error({ search: { reason: maybeReason } }));
  });

  test("末尾に / の付いたエラー画面も、同じ理由の route になる", async () => {
    const route = await runOnTestHost(
      playAuthAppAt("/auth/error/?reason=signin_failed", ({ play }) =>
        Effect.succeed(play.root.model()?.route),
      ),
    );
    expect(route).toEqual(AuthRoute.Error({ search: { reason: Option.some("signin_failed") } }));
  });

  test("理由の無いエラー画面は、理由なしの route になる", async () => {
    const route = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ play }) => Effect.succeed(play.root.model()?.route)),
    );
    expect(route).toEqual(AuthRoute.Error({ search: { reason: Option.none() } }));
  });

  test("URL が変わると、新しい URL の route に替わる", async () => {
    const route = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ play, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("/auth/error?reason=signin_failed");
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          return play.root.model()?.route;
        }),
      ),
    );
    expect(route).toEqual(AuthRoute.Error({ search: { reason: Option.some("signin_failed") } }));
  });
});

describe("エラー画面の application の link", () => {
  test("同じ application の route への link は、document を読み直さずに URL を替える", async () => {
    const { loaded, entries } = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ history, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("/auth/error?reason=signin_failed");
          return { loaded: history.loaded(), entries: history.entries() };
        }),
      ),
    );
    expect({ loaded, entries }).toEqual({
      loaded: [],
      entries: ["/auth/error", "/auth/error?reason=signin_failed"],
    });
  });

  test("別の application の path への link は、document を読み直す", async () => {
    const followedWithoutRelExternal = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ play, history, router }) =>
        Effect.gen(function* () {
          yield* router.navigate(SAME_ORIGIN_ACCOUNT_PATH);
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          return { loaded: history.loaded(), route: play.root.model()?.route };
        }),
      ),
    );
    expect(followedWithoutRelExternal.loaded).toEqual([]);
    expect(followedWithoutRelExternal.route?._tag).toBe("NotFound");

    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AccountLinkProbe, {});
        s.expect(HtmlLocator.role("link", { name: "アカウント" })).toHaveAttributes({
          href: SAME_ORIGIN_ACCOUNT_PATH,
          rel: "external",
        });
      }),
    );
  });

  test("外の site への link は、document を読み直す", async () => {
    const loaded = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ history, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("https://example.com/");
          return history.loaded();
        }),
      ),
    );
    expect(loaded).toEqual(["https://example.com/"]);
  });
});
