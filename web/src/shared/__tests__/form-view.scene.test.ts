import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Submission } from "../submission";
import { buttonView } from "../ui/button-view";
import { type FormLayout, formView } from "../ui/form-view";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ Submitted: {} });

const SUBMITTED = "送られた";

const formProbe = (config: Readonly<{ layout: FormLayout; ariaLabel?: string }>) =>
  Html.component({
    name: "FormProbe",
    model: Schema.Struct({ submitted: Schema.Boolean }),
    message: ProbeMessage,
  }).make({
    init: () => ({ submitted: false }),
    update: { Submitted: ($) => $.evolve({ submitted: true }) },
    view: (h, model) =>
      h.div.children(
        formView(h, {
          ...config,
          onSubmit: ProbeMessage.Submitted(),
          children: [
            buttonView(h, {
              label: "登録",
              type: "submit",
              look: "primary",
              submission: Submission.Idle(),
              isBlocked: false,
            }),
          ],
        }),
        model.submitted && h.p.attr("role", "status").children(SUBMITTED),
      ),
  });

const form = HtmlLocator.role("form", { name: "事業所登録フォーム" });

describe("formView", () => {
  test("旧い形と同じく novalidate を付け、先頭に必須の印の説明を出し、送信すると onSubmit の message を送る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          formProbe({ layout: "space-y-4", ariaLabel: "事業所登録フォーム" }),
          {},
        );
        s.expect(form)
          .toHaveAttributes({ novalidate: "", class: "space-y-4" })
          .expect(Locator.inside(form, Locator.text("* は必須の項目です。")))
          .toHaveAttribute("class", "w-full basis-full text-xs text-muted-foreground")
          .click(HtmlLocator.role("button", { name: "登録" }))
          .expect(HtmlLocator.role("status"))
          .toHaveText(SUBMITTED);
      }),
    );
  });

  test("ariaLabel を渡さない form は aria-label を持たない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(formProbe({ layout: "space-y-3" }), {});
        s.expect(Locator.tag("form")).toHaveAttributes({
          class: "space-y-3",
          "aria-label": false,
          novalidate: "",
        });
      }),
    );
  });
});
