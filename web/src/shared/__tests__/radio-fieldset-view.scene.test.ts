import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "./enabled";
import { radioFieldsetView } from "../ui/radio-fieldset-view";
import { runScoped } from "./effect-ui-runners";

const OrgCode = Schema.Literals(["corporation", "individual"]);
type OrgCode = typeof OrgCode.Type;

const ProbeMessage = UiSchema.TaggedEnum({ Selected: { value: OrgCode } });

const radioProbe = (isDisabled: boolean) =>
  Html.component({
    name: "RadioProbe",
    model: Schema.Struct({ selected: OrgCode }),
    message: ProbeMessage,
  }).make({
    init: () => ({ selected: "individual" as const }),
    update: { Selected: ($, { value }) => $.evolve({ selected: value }) },
    view: (h, model) =>
      radioFieldsetView(h, {
        id: "org-code",
        legend: "事業所の区分",
        name: "org_code",
        options: [
          { value: "corporation", label: "法人" },
          { value: "individual", label: "個人事業主" },
        ],
        selected: model.selected,
        onSelect: (value) => ProbeMessage.Selected({ value }),
        isDisabled,
      }),
  });

const group = HtmlLocator.role("group", { name: "事業所の区分" });
const corporation = HtmlLocator.role("radio", { name: "法人" });
const individual = HtmlLocator.role("radio", { name: "個人事業主" });

describe("radioFieldsetView", () => {
  test("旧い形と同じ legend・name・id (fieldset の id と value を - で繋ぐ) で描き、選んだ radio を onSelect の message で受ける", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(radioProbe(false), {});
        s.expect(group)
          .toHaveAttributes({ id: "org-code", "aria-labelledby": false })
          .expect(Locator.inside(group, Locator.tag("legend")))
          .toHaveAttribute("id", "org-code-legend")
          .expect(corporation)
          .toHaveAttributes({ id: "org-code-corporation", name: "org_code" })
          .expect(corporation)
          .toHaveValue("corporation")
          .expect(individual)
          .toBeChecked()
          .click(corporation)
          .expect(corporation)
          .toBeChecked()
          .expect(individual)
          .toBeChecked(false);
      }),
    );
  });

  test("isDisabled の時は、どの radio も native の disabled と data-disabled で無効にする", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(radioProbe(true), {});
        s.expect(group)
          .toHaveAttributes(ENABLED)
          .expect(corporation)
          .toHaveAttributes({ disabled: "", "data-disabled": "" })
          .expect(individual)
          .toHaveAttributes({ disabled: "", "data-disabled": "" });
      }),
    );
  });
});
