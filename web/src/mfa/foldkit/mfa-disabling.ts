import { Effect, Option, Schema, String } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { ShieldOff } from "lucide";

import {
  forThisRequest,
  PageRequestFields,
  firstPageRequest,
  pageRequestOf,
  withNextPageRequest,
} from "../../shared/page-request";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { Submission, submissionOf } from "../../shared/foldkit/submission";
import { buttonView } from "../../shared/foldkit/ui/button-view";
import {
  ConfirmationDialog,
  confirmationFoldsOf,
  Nothing,
  nothing,
  revise,
  submit,
} from "../../shared/foldkit/ui/confirmation-dialog";
import { moveFocusTo, returnFocusToOpener } from "../../shared/foldkit/ui/focus-after-close";
import { Dialog, dialogFooterView } from "../../shared/foldkit/ui/dialog-view";
import { inputView } from "../../shared/foldkit/ui/input-view";
import { formView } from "../../shared/foldkit/ui/form-view";
import { focusField } from "../../shared/foldkit/focus-field";
import { requiredErrorText } from "../../shared/required-field";
import {
  MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
  MFA_CODE_TEXTS,
  normalizeMfaCode,
  MfaCodeKindSchema,
  otherMfaCodeKind,
} from "../mfa-code";
import { MFA_TITLE_ID } from "../mfa-title-id";
import { mfaFailureText } from "../mfa-failure-messages";

export const OutMessage = defineMessageUnion({
  Disabled: {},
  RequiredSignIn: {},
});
export type OutMessage = typeof OutMessage.Type;

const Draft = Schema.Struct({
  kind: MfaCodeKindSchema,
  code: Schema.String,
  maybeRejection: Schema.Option(Schema.String),
});
type Draft = typeof Draft.Type;

export const Model = Schema.Struct({
  confirmation: ConfirmationDialog.Model({
    target: Nothing,
    draft: Draft,
    submitted: Nothing,
    report: OutMessage,
  }),
  ...PageRequestFields,
});
export type Model = typeof Model.Type;

const DisableFailure = contractFailure([
  "InvalidCode",
  "Locked",
  "NotEnabled",
  "RateLimited",
  "Unauthorized",
]);
type DisableFailure = typeof DisableFailure.Type;

export const Message = defineMessageUnion({
  ClickedDisable: {},
  ClickedCancel: {},
  GotDialogMessage: { message: Dialog.Message },
  UpdatedCode: { value: Schema.String },
  ClickedToggleCodeKind: {},
  SubmittedCode: {},
  SucceededDisableMfa: PageRequestFields,
  FailedDisableMfa: { ...PageRequestFields, failure: DisableFailure },
  CompletedFocusField: {},
});
export type Message = typeof Message.Type;

const CODE_INPUT_ID = "mfa-disable-code";

const FocusDisablingCode = Command.define("FocusDisablingCode", {
  messages: [Message.CompletedFocusField],
  execute: focusField(CODE_INPUT_ID).pipe(Effect.as(Message.CompletedFocusField())),
});
const DIALOG_ID = "mfa-disabling-dialog";

export const DisableMfa = Command.define("DisableMfa", {
  args: { ...PageRequestFields, code: Schema.String, kind: MfaCodeKindSchema },
  messages: [Message.SucceededDisableMfa, Message.FailedDisableMfa],
  execute: ({ code, kind, ...request }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.mfa.disable({ payload: { code, kind } });
      return Message.SucceededDisableMfa(request);
    }).pipe(
      messageOnFailure({
        failure: DisableFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedDisableMfa({ ...request, failure }),
      }),
    ),
});

const emptyDraft: Draft = { kind: "totp", code: "", maybeRejection: Option.none() };

export const init = (visit: number): Model => ({
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
  ...firstPageRequest(visit),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

export const { isSubmitting } = confirmationFolds;

const submitCode = (model: Model): UpdateReturn =>
  confirmationFolds.confirm(model, ({ draft }) => {
    const code = normalizeMfaCode(draft.code, draft.kind);
    if (String.isEmpty(code)) {
      return revise({
        draft: {
          ...draft,
          maybeRejection: Option.some(requiredErrorText(MFA_CODE_TEXTS[draft.kind].label)),
        },
        commands: [FocusDisablingCode()],
      });
    }
    const requested = withNextPageRequest(model);
    return submit({
      model: requested,
      draft: { ...draft, maybeRejection: Option.none() },
      submitted: nothing,
      commands: [DisableMfa({ ...pageRequestOf(requested), code, kind: draft.kind })],
    });
  });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedDisable: () => confirmationFolds.open(model, { target: nothing, draft: emptyDraft }),
    ClickedCancel: () => confirmationFolds.cancel(model),
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    UpdatedCode: ({ value }) =>
      confirmationFolds.reviseDraft(model, (draft) => ({
        ...draft,
        code: value,
        maybeRejection: Option.none(),
      })),
    ClickedToggleCodeKind: () =>
      confirmationFolds.reviseDraft(model, (draft) => ({
        kind: otherMfaCodeKind(draft.kind),
        code: "",
        maybeRejection: Option.none(),
      })),
    SubmittedCode: () => submitCode(model),
    SucceededDisableMfa: (response) =>
      forThisRequest(model, response, () =>
        confirmationFolds.closeThen(model, OutMessage.Disabled(), moveFocusTo(MFA_TITLE_ID)),
      ),
    FailedDisableMfa: ({ failure, ...response }) =>
      forThisRequest(model, response, () =>
        failure === "Unauthorized"
          ? confirmationFolds.closeThen(model, OutMessage.RequiredSignIn(), returnFocusToOpener)
          : confirmationFolds.returnToConfirming(
              model,
              (draft) => ({ ...draft, maybeRejection: Option.some(mfaFailureText(failure)) }),
              [FocusDisablingCode()],
            ),
      ),
    CompletedFocusField: () => ({ model }),
  });

const codeFormView = (model: Model, draft: Draft, h: HtmlBuilder<Message>): Html => {
  const texts = MFA_CODE_TEXTS[draft.kind];
  const submission = submissionOf(isSubmitting(model), draft.maybeRejection);
  return formView(
    {
      onSubmit: Message.SubmittedCode(),
      attributes: [h.Class("space-y-4")],
      children: [
        inputView(
          {
            id: CODE_INPUT_ID,
            label: texts.label,
            type: "text",
            value: draft.code,
            onInput: (value) => Message.UpdatedCode({ value }),
            submission,
            placeholder: texts.placeholder,
            autocomplete: "one-time-code",
            inputMode: texts.inputMode,
            maxLength: MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
            isAutoCorrectionOff: true,
            hint: texts.hint,
            maybeErrorMessage: draft.maybeRejection,
            enterKeyHint: "go",
          },
          h,
        ),
        buttonView(
          {
            label: texts.toggleLabel,
            type: "button",
            look: "subtleLink",
            submission: Submission.Idle(),
            isBlocked: isSubmitting(model),
            onClick: Message.ClickedToggleCodeKind(),
          },
          h,
        ),
        dialogFooterView(
          [
            buttonView(
              {
                label: "キャンセル",
                type: "button",
                look: "outlineInline",
                submission: Submission.Idle(),
                isBlocked: isSubmitting(model),
                onClick: Message.ClickedCancel(),
              },
              h,
            ),
            buttonView(
              {
                label: "無効にする",
                type: "submit",
                look: "destructive",
                submission,
                isBlocked: false,
                icon: ShieldOff,
              },
              h,
            ),
          ],
          h,
        ),
      ],
    },
    h,
  );
};

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.div(
    [],
    [
      buttonView(
        {
          label: "無効にする",
          type: "button",
          look: "outlineSmall",
          submission: Submission.Idle(),
          isBlocked: false,
          onClick: Message.ClickedDisable(),
        },
        h,
      ),
      confirmationFolds.view(
        model,
        {
          title: "多要素認証 (MFA) を無効にする",
          description:
            "無効にすると、ログイン時の確認コードの入力が不要になります。本人確認のため、現在の確認コードまたはリカバリーコードを入力してください。",
          body: Option.match(confirmationFolds.contextOf(model), {
            onNone: () => [],
            onSome: ({ draft }) => [codeFormView(model, draft, h)],
          }),
        },
        h,
      ),
    ],
  ),
);
