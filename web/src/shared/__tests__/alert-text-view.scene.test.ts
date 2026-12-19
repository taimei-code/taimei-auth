import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { alertTextView } from "../ui/alert-text-view";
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
