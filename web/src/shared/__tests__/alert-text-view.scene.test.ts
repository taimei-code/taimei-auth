import { describe, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { alertTextView, maybeAlertTextView } from "../ui/alert-text-view";
import { runScoped } from "./effect-ui-runners";

const AlertProbe = Html.component({
  name: "AlertProbe",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) => alertTextView(h, "読めませんでした。"),
});

describe("alertTextView", () => {
  test("文言を role=alert で出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AlertProbe, {});
        s.expect(HtmlLocator.role("alert"))
          .toHaveText("読めませんでした。")
          .expect(HtmlLocator.role("alert"))
          .toHaveAttribute("class", "text-sm text-destructive");
      }),
    );
  });
});

const maybeAlertProbe = (maybeText: Option.Option<string>) =>
  Html.component({
    name: "MaybeAlertProbe",
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.section.children(maybeAlertTextView(h, maybeText)),
  });

describe("maybeAlertTextView", () => {
  test("文言が在る時は旧い形と同じ属性と class の alert を出し、無い時は何も出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const shown = yield* HtmlScene.make(maybeAlertProbe(Option.some("送れませんでした")), {});
        shown
          .expect(HtmlLocator.role("alert"))
          .toHaveAttributes({ role: "alert", class: "text-sm text-destructive" })
          .expect(HtmlLocator.role("alert"))
          .toHaveText("送れませんでした");
        const hidden = yield* HtmlScene.make(maybeAlertProbe(Option.none()), {});
        hidden
          .expect(HtmlLocator.role("alert"))
          .toBeAbsent()
          .expect(Locator.inside(Locator.tag("section"), Locator.tag("p")))
          .toHaveCount(0);
      }),
    );
  });
});
