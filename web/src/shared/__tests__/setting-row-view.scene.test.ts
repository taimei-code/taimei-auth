import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { settingRowView } from "../ui/setting-row-view";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ Pressed: {} });

const rowProbe = (withChildren: boolean) =>
  Html.component({
    name: "SettingRowProbe",
    model: Schema.Null,
    message: ProbeMessage,
  }).make({
    init: () => null,
    update: { Pressed: ($) => $.model },
    view: (h) =>
      h.ul.children(
        settingRowView(h, {
          titleId: "mfa-title",
          title: "二要素認証",
          description: "ログイン時に確認します",
          details: withChildren ? [h.p.class("detail").children("設定済み")] : [],
          actions: withChildren
            ? [h.button.on("click", ProbeMessage.Pressed()).children("変更")]
            : [],
        }),
      ),
  });

const row = Locator.tag("li");

describe("settingRowView", () => {
  test("li の中に、id を付けた h2 の title と説明を左に、actions を右の div に並べる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(rowProbe(true), {});
        s.expect(row)
          .toHaveAttribute("class", "flex items-start justify-between gap-4 py-5")
          .expect(HtmlLocator.role("heading", { level: 2, name: "二要素認証" }))
          .toHaveAttributes({ id: "mfa-title", class: "font-medium" })
          .expect(Locator.inside(row, Locator.className("min-w-0")))
          .toExist()
          .expect(Locator.text("ログイン時に確認します"))
          .toHaveAttribute("class", "mt-1 text-sm text-muted-foreground")
          .expect(Locator.inside(Locator.className("min-w-0"), Locator.className("detail")))
          .toHaveText("設定済み")
          .expect(Locator.className("shrink-0"))
          .toHaveAttribute("class", "flex shrink-0 items-center gap-3")
          .expect(Locator.inside(Locator.className("shrink-0"), Locator.tag("button")))
          .toHaveText("変更");
      }),
    );
  });

  test("details と actions が空でも、title と説明と actions の div を描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(rowProbe(false), {});
        s.expect(Locator.className("detail"))
          .toBeAbsent()
          .expect(Locator.className("shrink-0"))
          .toExist()
          .expect(Locator.inside(Locator.className("shrink-0"), Locator.tag("button")))
          .toBeAbsent();
      }),
    );
  });
});
