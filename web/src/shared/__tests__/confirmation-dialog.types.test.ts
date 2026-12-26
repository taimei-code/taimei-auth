import { expect, test } from "bun:test";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { type Confirmation as Phase, ConfirmationDialog } from "../ui/confirmation-dialog";
import { returnFocusToOpener } from "../ui/focus-after-close";

const Confirmation = ConfirmationDialog.Model({
  target: Schema.String,
  draft: Schema.String,
  submitted: Schema.String,
});
const modelHoldsEveryPhase = (phase: Phase<string, string, string>): typeof Confirmation.Type =>
  phase;
const Message = UiSchema.TaggedEnum({ ...ConfirmationDialog.closeMessages, PressedClose: {} });
const Events = UiSchema.TaggedEnum({ Reported: {} });

Html.component({
  name: "UnreportableProbe",
  model: Schema.Struct({ confirmation: Confirmation }),
  message: Message,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    ...ConfirmationDialog.closeHandlers,
    PressedClose: ($) =>
      ConfirmationDialog.closeThen(
        $,
        // @ts-expect-error 親への報告を持たない component は、報告して閉じる遷移を書けない
        Events.Reported(),
        returnFocusToOpener,
      ),
  },
  view: (h) => h.div,
});

const SignInEvents = UiSchema.TaggedEnum({ Reported: {}, RequiredSignIn: {} });

Html.component({
  name: "ClosingForSignInProbe",
  model: Schema.Struct({ confirmation: Confirmation }),
  message: Message,
  events: SignInEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    ...ConfirmationDialog.closeHandlers,
    PressedClose: ($) =>
      ConfirmationDialog.closeThen(
        $,
        // @ts-expect-error ログインの依頼は dialog を開いたまま whenRefused が出す
        SignInEvents.RequiredSignIn(),
        returnFocusToOpener,
      ),
  },
  view: (h) => h.div,
});

Html.component({
  name: "SwappedHandlersProbe",
  model: Schema.Struct({ confirmation: Confirmation }),
  message: Message,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    // @ts-expect-error 閉じる要求の handler に、閉じ終わりの handler は置けない
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    SettledConfirmationClose: ($) => $.model,
    PressedClose: ($) => $.model,
  },
  view: (h) => h.div,
});

Html.component({
  name: "UnnamedFieldProbe",
  model: Schema.Struct({ dialog: Confirmation }),
  message: Message,
}).make({
  init: () => ({ dialog: ConfirmationDialog.init }),
  update: {
    // @ts-expect-error dialog の状態は confirmation という名前の field に置く
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ($) => $.model,
    PressedClose: ($) => $.model,
  },
  view: (h) => h.div,
});

Html.component({
  name: "UnclosableProbe",
  model: Schema.Struct({ confirmation: Confirmation }),
  message: UiSchema.TaggedEnum({ PressedClose: {} }),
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

test("handler と message の取り違えと、Model に欠けた段階は typecheck で落ちる (runtime の検証は無い)", () => {
  expect(modelHoldsEveryPhase(ConfirmationDialog.init)).toEqual({ _tag: "Closed" });
});
