import { expect, test } from "bun:test";
import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { type Confirmation, ConfirmationDialog } from "../ui/confirmation-dialog";
import { returnFocusToOpener } from "../ui/focus-after-close";

const confirmationOf = (confirmation: Confirmation<string, string, string>) => confirmation;

// @ts-expect-error 閉じている状態は対象を持てない
confirmationOf({ _tag: "Closed", target: "対象" });

// @ts-expect-error 確認中の状態は対象なしでは作れない
confirmationOf({ _tag: "Confirming", draft: "下書き" });

// @ts-expect-error 送信中の状態は送った中身なしでは作れない
confirmationOf({ _tag: "Submitting", target: "対象", draft: "下書き" });

// @ts-expect-error 閉じかけの状態は送った中身の入れ物なしでは作れない
confirmationOf({
  _tag: "Closing",
  target: "対象",
  draft: "下書き",
  focusAfterClose: returnFocusToOpener,
});

// @ts-expect-error 閉じかけの状態は閉じた後の focus の行き先なしでは作れない
confirmationOf({
  _tag: "Closing",
  target: "対象",
  draft: "下書き",
  maybeSubmitted: Option.none(),
});

const ProbeModel = ConfirmationDialog.Model({
  target: Schema.String,
  draft: Schema.String,
  submitted: Schema.String,
});

const modelIsConfirmation = (model: typeof ProbeModel.Type): Confirmation<string, string, string> =>
  model;
const confirmationIsModel = (
  confirmation: Confirmation<string, string, string>,
): typeof ProbeModel.Type => confirmation;

const ProbeMessage = UiSchema.TaggedEnum({ PressedClose: {}, PressedQuietClose: {} });
const ProbeEvents = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

Html.component({
  name: "ReportingProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: ProbeMessage,
  events: ProbeEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    PressedClose: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen($.model.confirmation, "報告", returnFocusToOpener),
        (confirmation) => $.evolve({ confirmation }),
        (report) => ProbeEvents.Reported({ report }),
      ),
    PressedQuietClose: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeQuietly($.model.confirmation),
        (confirmation) => $.evolve({ confirmation }),
      ),
  },
  view: (h) => h.div,
});

Html.component({
  name: "ForgetfulProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: ProbeMessage,
  events: ProbeEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    PressedClose: ($) =>
      // @ts-expect-error 報告を返す遷移は、報告を親へ出す関数を渡さずには進められない
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen($.model.confirmation, "報告", returnFocusToOpener),
        (confirmation) => $.evolve({ confirmation }),
      ),
    PressedQuietClose: ($) => $.model,
  },
  view: (h) => h.div,
});

test("初期の確認の dialog は閉じている (対象を持たないことは typecheck で検査する)", () => {
  expect(ConfirmationDialog.init).toEqual({ _tag: "Closed" });
  expect([modelIsConfirmation, confirmationIsModel]).toHaveLength(2);
});
