import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { cardClassNames } from "../../shared/ui/class-names";
import { authPageCardView } from "../auth-page-card-view";

const CardProbe = (width: "sm" | "md", extras: boolean) =>
  Html.component({
    name: "AuthPageCardProbe",
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      authPageCardView(h, {
        title: "ログイン",
        description: "アカウントにログインします",
        width,
        content: [h.p.children("本文")],
        ...(extras
          ? {
              hidden: [h.p.attr("data-probe", "hidden").children("隠した部品")],
              outside: [h.p.attr("data-probe", "outside").children("枠の外")],
            }
          : {}),
      }),
  });

const card = Locator.className(cardClassNames.root.split(" ")[0] ?? "");

describe("authPageCardView", () => {
  test.each([
    ["sm", "max-w-sm"],
    ["md", "max-w-md"],
  ] as const)("width %s は枠に %s を付け、title・description・本文・注意書きを出す", async (width, widthClass) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CardProbe(width, false), {});
        s.expect(card)
          .toHaveAttribute("class", new RegExp(`\\bw-full ${widthClass}$`))
          .expect(HtmlLocator.role("heading", { level: 1, name: "ログイン" }))
          .toHaveAttribute("class", cardClassNames.title)
          .expect(Locator.text("アカウントにログインします"))
          .toHaveAttribute("class", cardClassNames.description)
          .expect(Locator.text("本文"))
          .toExist()
          .expect(Locator.text("URL が auth.taimei-code.com であることを確認してください"))
          .toHaveAttribute("class", `${cardClassNames.footer} text-xs text-muted-foreground`);
      }),
    );
  });

  test("hidden と outside は、枠の中でなく枠の外に出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CardProbe("sm", true), {});
        s.expect(Locator.attr("data-probe", "hidden"))
          .toHaveText("隠した部品")
          .expect(Locator.attr("data-probe", "outside"))
          .toHaveText("枠の外")
          .expect(Locator.inside(card, Locator.attr("data-probe")))
          .toBeAbsent();
      }),
    );
  });
});
