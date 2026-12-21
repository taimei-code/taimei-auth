import { Effect, Option, Schema, String } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { Plus } from "lucide";

import { OrgCodeSchema } from "@core/company/company-contract";
import type { OrgCode } from "@core/company/org-code";

import {
  forThisRequest,
  PageRequestFields,
  firstPageRequest,
  pageRequestOf,
  withNextPageRequest,
} from "../../shared/page-request";
import { transportOutcomeTexts } from "../../shared/failure-message";
import { focusField } from "../../shared/foldkit/focus-field";
import { isBlank, maybeFieldError } from "../../shared/required-field";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { formView } from "../../shared/foldkit/ui/form-view";
import { Submission, submissionOf } from "../../shared/foldkit/submission";
import { maybeAlertTextView } from "../../shared/foldkit/ui/alert-text-view";
import { buttonView } from "../../shared/foldkit/ui/button-view";
import {
  ConfirmationDialog,
  confirmationFoldsOf,
  Nothing,
  nothing,
  revise,
  submit,
} from "../../shared/foldkit/ui/confirmation-dialog";
import { returnFocusToOpener } from "../../shared/foldkit/ui/focus-after-close";
import { Dialog, dialogFooterView } from "../../shared/foldkit/ui/dialog-view";
import { inputView } from "../../shared/foldkit/ui/input-view";
import { radioFieldsetView } from "../../shared/foldkit/ui/radio-fieldset-view";
import { orgCodeOptionsIn } from "../org-code-options";

export const OutMessage = defineMessageUnion({
  AddedCompany: { companyName: Schema.String },
  RequiredSignIn: {},
});
export type OutMessage = typeof OutMessage.Type;

const Draft = Schema.Struct({
  name: Schema.String,
  orgCode: OrgCodeSchema,
  showsRequiredErrors: Schema.Boolean,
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

const AddCompanyFailure = contractFailure(["Unauthorized"]);

export const Message = defineMessageUnion({
  ClickedAddCompany: {},
  GotDialogMessage: { message: Dialog.Message },
  UpdatedName: { value: Schema.String },
  SelectedOrgCode: { orgCode: OrgCodeSchema },
  SubmittedAddCompanyForm: {},
  SucceededAddCompany: { ...PageRequestFields, companyName: Schema.String },
  FailedAddCompany: { ...PageRequestFields, failure: AddCompanyFailure },
  CompletedFocusField: {},
});
export type Message = typeof Message.Type;

const NAME_FIELD = { id: "add-company-name", label: "事業所名" } as const;

const FocusAddCompanyName = Command.define("FocusAddCompanyName", {
  messages: [Message.CompletedFocusField],
  execute: focusField(NAME_FIELD.id).pipe(Effect.as(Message.CompletedFocusField())),
});

const isAddedCompany = Schema.is(Message.SucceededAddCompany);

export const visitOfCompanyChange = (message: Message): Option.Option<number> =>
  isAddedCompany(message) ? Option.some(message.visit) : Option.none();

const ADD_FAILURE_TEXTS = transportOutcomeTexts("事業所の作成に失敗しました。");

const DEFAULT_ORG_CODE: OrgCode = "CORPORATE";

const ORG_CODE_OPTIONS = orgCodeOptionsIn(["CORPORATE", "PERSONAL"]);

export const AddCompany = Command.define("AddCompany", {
  args: { ...PageRequestFields, name: Schema.String, orgCode: OrgCodeSchema },
  messages: [Message.SucceededAddCompany, Message.FailedAddCompany],
  execute: ({ name, orgCode, ...request }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.company.add({ payload: { name, org_code: orgCode } });
      return Message.SucceededAddCompany({ ...request, companyName: name });
    }).pipe(
      messageOnFailure({
        failure: AddCompanyFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedAddCompany({ ...request, failure }),
      }),
    ),
});

const DIALOG_ID = "add-company-dialog";

const emptyDraft: Draft = {
  name: "",
  orgCode: DEFAULT_ORG_CODE,
  showsRequiredErrors: false,
  maybeRejection: Option.none(),
};

export const init = (visit: number): Model => ({
  ...firstPageRequest(visit),
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

export const { isSubmitting } = confirmationFolds;

const submitForm = (model: Model): UpdateReturn =>
  confirmationFolds.confirm(model, ({ draft }) => {
    const name = String.trim(draft.name);
    if (isBlank(name)) {
      return revise({
        draft: { ...draft, showsRequiredErrors: true },
        commands: [FocusAddCompanyName()],
      });
    }
    const requested = withNextPageRequest(model);
    return submit({
      model: requested,
      draft: { ...draft, showsRequiredErrors: false, maybeRejection: Option.none() },
      submitted: nothing,
      commands: [AddCompany({ ...pageRequestOf(requested), name, orgCode: draft.orgCode })],
    });
  });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedAddCompany: () => confirmationFolds.open(model, { target: nothing, draft: emptyDraft }),
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    UpdatedName: ({ value }) =>
      confirmationFolds.reviseDraft(model, (draft) => ({ ...draft, name: value })),
    SelectedOrgCode: ({ orgCode }) =>
      confirmationFolds.reviseDraft(model, (draft) => ({ ...draft, orgCode })),
    SubmittedAddCompanyForm: () => submitForm(model),
    SucceededAddCompany: (added) =>
      forThisRequest(model, added, () =>
        confirmationFolds.closeThen(
          model,
          OutMessage.AddedCompany({ companyName: added.companyName }),
          returnFocusToOpener,
        ),
      ),
    FailedAddCompany: ({ failure, ...request }) =>
      forThisRequest(model, request, () =>
        failure === "Unauthorized"
          ? { model, outMessage: OutMessage.RequiredSignIn() }
          : confirmationFolds.returnToConfirming(model, (draft) => ({
              ...draft,
              maybeRejection: Option.some(ADD_FAILURE_TEXTS[failure]),
            })),
      ),
    CompletedFocusField: () => ({ model }),
  });

const addCompanyFormView = (
  model: Model,
  draft: Draft,
  isBlocked: boolean,
  h: HtmlBuilder<Message>,
): Html => {
  const submission = submissionOf(isSubmitting(model), draft.maybeRejection);
  return formView(
    {
      onSubmit: Message.SubmittedAddCompanyForm(),
      attributes: [h.Class("space-y-4"), h.AriaLabel("事業所追加フォーム")],
      children: [
        inputView(
          {
            ...NAME_FIELD,
            type: "text",
            value: draft.name,
            onInput: (value) => Message.UpdatedName({ value }),
            submission,
            placeholder: "例: 株式会社サンプル / 山田太郎",
            autocomplete: "organization",
            maxLength: 100,
            hint: "法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)",
            maybeErrorMessage: maybeFieldError(draft.showsRequiredErrors, {
              ...NAME_FIELD,
              value: draft.name,
            }),
            enterKeyHint: "done",
          },
          h,
        ),
        radioFieldsetView(
          {
            id: "add-org-code",
            legend: "事業形態",
            name: "add-org-code",
            options: ORG_CODE_OPTIONS,
            selected: draft.orgCode,
            onSelect: (orgCode) => Message.SelectedOrgCode({ orgCode }),
            isDisabled: isSubmitting(model),
          },
          h,
        ),
        ...maybeAlertTextView(draft.maybeRejection, h),
        dialogFooterView(
          [
            buttonView(
              {
                label: "作成する",
                type: "submit",
                look: "primaryInline",
                submission,
                isBlocked,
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

type ViewInputs = Readonly<{ isBlocked: boolean }>;

export const view = Submodel.defineView<Model, Message, ViewInputs>((model, { isBlocked }, h) =>
  h.div(
    [h.Class("shrink-0")],
    [
      buttonView(
        {
          label: "事業所を追加",
          type: "button",
          look: "primarySmall",
          submission: Submission.Idle(),
          isBlocked: false,
          onClick: Message.ClickedAddCompany(),
          icon: Plus,
        },
        h,
      ),
      confirmationFolds.view(
        model,
        {
          title: "事業所を追加",
          description:
            "新しい事業所を作成します。作成後は自動でこの事業所に切り替わり、あなたがオーナーになります。",
          body: Option.match(confirmationFolds.contextOf(model), {
            onNone: () => [],
            onSome: ({ draft }) => [addCompanyFormView(model, draft, isBlocked, h)],
          }),
        },
        h,
      ),
    ],
  ),
);
