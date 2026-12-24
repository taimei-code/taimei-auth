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

const ProbeMessage = UiSchema.TaggedEnum({
  ...ConfirmationDialog.closeMessages,
  PressedClose: {},
  PressedQuietClose: {},
});
const ProbeEvents = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

Html.component({
  name: "ReportingProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: ProbeMessage,
  events: ProbeEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    PressedClose: ($) =>
      ConfirmationDialog.closeThen(
        $,
        ProbeEvents.Reported({ report: "報告" }),
        returnFocusToOpener,
      ),
    PressedQuietClose: ($) => ConfirmationDialog.closeQuietly($),
  },
  view: (h) => h.div,
});

Html.component({
  name: "UnreportableProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: ProbeMessage,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    PressedClose: ($) =>
      ConfirmationDialog.closeThen(
        $,
        // @ts-expect-error 親への報告を持たない component は、報告して閉じる遷移を書けない
        ProbeEvents.Reported({ report: "報告" }),
        returnFocusToOpener,
      ),
    PressedQuietClose: ($) => $.model,
  },
  view: (h) => h.div,
});

Html.component({
  name: "SwappedHandlersProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: ProbeMessage,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    // @ts-expect-error 閉じる要求の handler に、閉じ終わりの handler は置けない
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    SettledConfirmationClose: ($) => $.model,
    PressedClose: ($) => $.model,
    PressedQuietClose: ($) => $.model,
  },
  view: (h) => h.div,
});

Html.component({
  name: "UnnamedFieldProbe",
  model: Schema.Struct({ dialog: ProbeModel }),
  message: ProbeMessage,
}).make({
  init: () => ({ dialog: ConfirmationDialog.init }),
  update: {
    // @ts-expect-error dialog の状態は confirmation という名前の field に置く
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ($) => $.model,
    PressedClose: ($) => $.model,
    PressedQuietClose: ($) => $.model,
  },
  view: (h) => h.div,
});

const UnclosableMessage = UiSchema.TaggedEnum({ PressedClose: {} });

Html.component({
  name: "UnclosableProbe",
  model: Schema.Struct({ confirmation: ProbeModel }),
  message: UnclosableMessage,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: { PressedClose: ($) => $.model },
  view: (h, { confirmation }) =>
    // @ts-expect-error 閉じる 2 つの message を持たない component は、確認の dialog を描けない
    ConfirmationDialog.view(h, confirmation, {
      key: "unclosable",
      title: "確認",
      description: "確認の説明",
      body: [],
    }),
});

test("初期の確認の dialog は閉じている (対象を持たないことは typecheck で検査する)", () => {
  expect(ConfirmationDialog.init).toEqual({ _tag: "Closed" });
  expect([modelIsConfirmation, confirmationIsModel]).toHaveLength(2);
});
