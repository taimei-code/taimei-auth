import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  canaryHeadOf,
  canaryIconId,
  canaryTokensView,
  maybeCanaryTokenIdOf,
} from "../canary-tokens";

const CanaryProbe = (maybeTokenId: Option.Option<string>) =>
  Html.component({
    name: "CanaryProbe",
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.div.children(canaryTokensView(h, maybeTokenId)),
  });

describe("canary の token", () => {
  test.each([
    [undefined, Option.none()],
    ["", Option.none()],
    ["token-1", Option.some("token-1")],
  ])("設定の値 %p は、埋め込む token %p になる (未設定と空は埋め込まない)", (configured, expected) => {
    expect(maybeCanaryTokenIdOf(configured)).toEqual(expected);
  });

  test("token があれば、favicon の head の entry を 1 つ返す", () => {
    expect(canaryHeadOf(Option.some("token-1"))).toEqual([
      HtmlHead.link({
        rel: "icon",
        href: "/auth/canary-token/token-1.ico",
        type: "image/x-icon",
        key: canaryIconId,
      }),
    ]);
  });

  test("token が無ければ、head の entry を返さない", () => {
    expect(canaryHeadOf(Option.none())).toEqual([]);
  });

  test("token があれば、見えない link と hidden の input を描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CanaryProbe(Option.some("token-1")), {});
        s.expect(Locator.tag("a")).toHaveAttributes({
          href: "/auth/canary-token/token-1",
          "aria-hidden": "true",
          tabindex: "-1",
        });
        s.expect(Locator.attr("name", "canary_token")).toHaveAttributes({
          type: "hidden",
          "aria-hidden": "true",
        });
      }),
    );
  });

  test("token が無ければ、何も描かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CanaryProbe(Option.none()), {});
        s.expect(Locator.tag("a")).toBeAbsent().expect(Locator.tag("input")).toBeAbsent();
      }),
    );
  });
});
