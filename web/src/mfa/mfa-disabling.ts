import { Effect, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ShieldOff } from "lucide";

import { focusField } from "../shared/focus-field";
import { requiredErrorText } from "../shared/required-field";
import { contractFailure, messageOnFailure } from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { Submission, submissionOf } from "../shared/submission";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, revise, submit } from "../shared/ui/confirmation-dialog";
import { dialogFooterView } from "../shared/ui/dialog-view";
import { returnFocusToOpener } from "../shared/ui/focus-after-close";
import { formView } from "../shared/ui/form-view";
import { inputView } from "../shared/ui/input-view";
import {
  MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
  MFA_CODE_TEXTS,
  MfaCodeKindSchema,
  normalizeMfaCode,
  otherMfaCodeKind,
} from "./mfa-code";
import { mfaFailureText } from "./mfa-failure-messages";

const Draft = Schema.Struct({
  kind: MfaCodeKindSchema,
  code: Schema.String,
  maybeRejection: Schema.Option(Schema.String),
});
type Draft = typeof Draft.Type;

const DisableFailure = contractFailure([
  "InvalidCode",
  "Locked",
  "NotEnabled",
  "RateLimited",
  "Unauthorized",
]);

export const MfaDisablingMessage = UiSchema.TaggedEnum({
  ClickedDisable: {},
  RequestedClose: {},
  SettledClose: {},
  UpdatedCode: { value: Schema.String },
  ClickedToggleCodeKind: {},
  SubmittedCode: {},
  SucceededDisableMfa: {},
  FailedDisableMfa: { failure: DisableFailure },
});
type MfaDisablingMessage = typeof MfaDisablingMessage.Type;

export const MfaDisablingEvents = UiSchema.TaggedEnum({ Disabled: {}, RequiredSignIn: {} });

export class DisableMfa extends Command.Service<DisableMfa>()("mfa/DisableMfa", {
  args: { code: Schema.String, kind: MfaCodeKindSchema },
  success: MfaDisablingMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ code, kind }) =>
        client.mfa.disable({ payload: { code, kind } }).pipe(
          Effect.uninterruptible,
          Effect.as(MfaDisablingMessage.SucceededDisableMfa()),
          messageOnFailure({
            failure: DisableFailure,
            asUnexpected: [],
            toMessage: (failure) => MfaDisablingMessage.FailedDisableMfa({ failure }),
          }),
        );
    }),
  );
}

const CODE_INPUT_ID = "mfa-disable-code";

const focusDisablingCode = focusField(CODE_INPUT_ID);

const emptyDraft: Draft = { kind: "totp", code: "", maybeRejection: Option.none() };

const Nothing = Schema.Null;

type SubmitCommand = typeof focusDisablingCode | ReturnType<typeof DisableMfa.make>;

const codeFormView = (
  h: Html.H<MfaDisablingMessage>,
  draft: Draft,
  isSubmitting: boolean,
): View.Element<MfaDisablingMessage> => {
  const texts = MFA_CODE_TEXTS[draft.kind];
  const submission = submissionOf(isSubmitting, draft.maybeRejection);
  return formView(h, {
    onSubmit: MfaDisablingMessage.SubmittedCode(),
    layout: "space-y-4",
    children: [
      inputView(h, {
        id: CODE_INPUT_ID,
        label: texts.label,
        type: "text",
        value: draft.code,
        onInput: (value) => MfaDisablingMessage.UpdatedCode({ value }),
        submission,
        placeholder: texts.placeholder,
        autocomplete: "one-time-code",
        inputMode: texts.inputMode,
        maxLength: MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
        isAutoCorrectionOff: true,
        hint: texts.hint,
        maybeErrorMessage: draft.maybeRejection,
        enterKeyHint: "go",
      }),
      buttonView(h, {
        label: texts.toggleLabel,
        type: "button",
        look: "subtleLink",
        submission: Submission.Idle(),
        isBlocked: isSubmitting,
        onClick: MfaDisablingMessage.ClickedToggleCodeKind(),
      }),
      dialogFooterView(h, [
        buttonView(h, {
          label: "キャンセル",
          type: "button",
          look: "outlineInline",
          submission: Submission.Idle(),
          isBlocked: isSubmitting,
          onClick: MfaDisablingMessage.RequestedClose(),
        }),
        buttonView(h, {
          label: "無効にする",
          type: "submit",
          look: "destructive",
          submission,
          isBlocked: false,
          icon: ShieldOff,
        }),
      ]),
    ],
  });
};

export const MfaDisablingNoDeps = Html.component({
  name: "MfaDisabling",
  props: Schema.Struct({ showsOpener: Schema.Boolean }),
  model: Schema.Struct({
    confirmation: ConfirmationDialog.Model({ target: Nothing, draft: Draft, submitted: Nothing }),
  }),
  message: MfaDisablingMessage,
  events: MfaDisablingEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    ClickedDisable: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.open($.model.confirmation, { target: null, draft: emptyDraft }),
        (confirmation) => $.evolve({ confirmation }),
      ),
    RequestedClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SettledClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.settle($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    UpdatedCode: ($, { value }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({
          ...draft,
          code: value,
          maybeRejection: Option.none(),
        })),
        (confirmation) => $.evolve({ confirmation }),
      ),
    ClickedToggleCodeKind: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({
          ...emptyDraft,
          kind: otherMfaCodeKind(draft.kind),
        })),
        (confirmation) => $.evolve({ confirmation }),
      ),
    SubmittedCode: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.confirm<null, Draft, null, SubmitCommand>(
          $.model.confirmation,
          ({ draft }) => {
            const code = normalizeMfaCode(draft.code, draft.kind);
            return String.isEmpty(code)
              ? revise({
                  draft: {
                    ...draft,
                    maybeRejection: Option.some(
                      requiredErrorText(MFA_CODE_TEXTS[draft.kind].label),
                    ),
                  },
                  commands: [focusDisablingCode],
                })
              : submit({
                  draft: { ...draft, maybeRejection: Option.none() },
                  submitted: null,
                  commands: [DisableMfa.make({ code, kind: draft.kind })],
                });
          },
        ),
        (confirmation) => $.evolve({ confirmation }),
      ),
    SucceededDisableMfa: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen(
          $.model.confirmation,
          MfaDisablingEvents.Disabled(),
          returnFocusToOpener,
        ),
        (confirmation) => $.evolve({ confirmation }),
        (event) => event,
      ),
    FailedDisableMfa: ($, { failure }) =>
      failure === "Unauthorized"
        ? ConfirmationDialog.stepped(
            ConfirmationDialog.closeThen(
              $.model.confirmation,
              MfaDisablingEvents.RequiredSignIn(),
              returnFocusToOpener,
            ),
            (confirmation) => $.evolve({ confirmation }),
            (event) => event,
          )
        : ConfirmationDialog.stepped(
            ConfirmationDialog.returnToConfirming(
              $.model.confirmation,
              (draft) => ({ ...draft, maybeRejection: Option.some(mfaFailureText(failure)) }),
              [focusDisablingCode],
            ),
            (confirmation) => $.evolve({ confirmation }),
          ),
  },
  view: (h, { confirmation }) =>
    View.build(h.div.class("contents"), [
      h.props.showsOpener &&
        View.build(h.div, [
          buttonView(h, {
            label: "無効にする",
            type: "button",
            look: "outlineSmall",
            submission: Submission.Idle(),
            isBlocked: false,
            onClick: MfaDisablingMessage.ClickedDisable(),
          }),
        ]),
      ConfirmationDialog.view(h, confirmation, {
        key: "mfa-disabling",
        title: "多要素認証 (MFA) を無効にする",
        description:
          "無効にすると、ログイン時の確認コードの入力が不要になります。本人確認のため、現在の確認コードまたはリカバリーコードを入力してください。",
        body: Option.match(ConfirmationDialog.contextOf(confirmation), {
          onNone: () => [],
          onSome: ({ draft }) => [
            codeFormView(h, draft, ConfirmationDialog.isSubmitting(confirmation)),
          ],
        }),
        onRequestClose: MfaDisablingMessage.RequestedClose(),
        onClosed: MfaDisablingMessage.SettledClose(),
      }),
    ]),
});

export const MfaDisabling = MfaDisablingNoDeps.pipe(Component.provide(DisableMfa.layer));
