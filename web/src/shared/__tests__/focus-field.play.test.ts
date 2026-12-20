import { describe, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";

import { focusField } from "../focus-field";
import { Submission } from "../submission";
import { buttonView } from "../ui/button-view";
import { inputView } from "../ui/input-view";
import { runOnTestHost } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ PressedFocus: { id: Schema.String } });

const FocusProbe = Html.component({
  name: "FocusProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { PressedFocus: ($, { id }) => $.run(focusField(id)) },
  view: (h) =>
    h.div.children(
      inputView(h, {
        id: "email",
        label: "メールアドレス",
        type: "email",
        value: "",
        submission: Submission.Idle(),
        placeholder: "you@example.com",
        autocomplete: "email",
        enterKeyHint: "next",
        maybeErrorMessage: Option.none(),
      }),
      ["email", "missing"].map((id) =>
        buttonView(h, {
          label: `${id} へ`,
          type: "button",
          look: "outlineSmall",
          submission: Submission.Idle(),
          isBlocked: false,
          onClick: ProbeMessage.PressedFocus({ id }),
        }),
      ),
    ),
});

const email = HtmlLocator.label("メールアドレス");

describe("focusField", () => {
  test("inputView が描いた id の input へ focus を移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(FocusProbe, {});
        yield* play.expect(email).toBeFocused(false);
        yield* play.click(HtmlLocator.role("button", { name: "email へ" }));
        yield* play.expect(email).toBeFocused();
      }),
    );
  });

  test("id の要素が無くても失敗せず、focus はそのまま残る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(FocusProbe, {});
        const missing = HtmlLocator.role("button", { name: "missing へ" });
        yield* play.click(missing);
        yield* play.expect(missing).toBeFocused();
        yield* play.expect(email).toBeFocused(false);
      }),
    );
  });
});
