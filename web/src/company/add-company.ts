import { Effect, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus } from "lucide";

import { OrgCodeSchema } from "@core/company/company-contract";

import { CompanyChangedSignal } from "../account/company-changed-signal";
import { PageOperations } from "../account/page-operations";
import { transportOutcomeTexts } from "../shared/failure-message";
import { focusField } from "../shared/focus-field";
import { isBlank, maybeFieldError } from "../shared/required-field";
import { contractFailure, messageOnFailure } from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { Submission, submissionOf } from "../shared/submission";
import { maybeAlertTextView } from "../shared/ui/alert-text-view";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, revise, submit } from "../shared/ui/confirmation-dialog";
import { dialogFooterView } from "../shared/ui/dialog-view";
import { returnFocusToOpener } from "../shared/ui/focus-after-close";
import { formView } from "../shared/ui/form-view";
import { inputView } from "../shared/ui/input-view";
import { radioFieldsetView } from "../shared/ui/radio-fieldset-view";
import { orgCodeOptionsIn } from "./org-code-options";

const Draft = Schema.Struct({
  name: Schema.String,
  orgCode: OrgCodeSchema,
  showsRequiredErrors: Schema.Boolean,
  maybeRejection: Schema.Option(Schema.String),
});
type Draft = typeof Draft.Type;

const AddCompanyFailure = contractFailure(["Unauthorized"]);

export const CompanyAdditionMessage = UiSchema.TaggedEnum({
  ClickedAddCompany: {},
  RequestedClose: {},
  SettledClose: {},
  UpdatedName: { value: Schema.String },
  SelectedOrgCode: { orgCode: OrgCodeSchema },
  SubmittedAddCompanyForm: {},
  SucceededAddCompany: { companyName: Schema.String },
  FailedAddCompany: { failure: AddCompanyFailure },
});
export type CompanyAdditionMessage = typeof CompanyAdditionMessage.Type;

export const CompanyAdditionEvents = UiSchema.TaggedEnum({
  AddedCompany: { companyName: Schema.String },
  RequiredSignIn: {},
});

export class AddCompany extends Command.Service<AddCompany>()("company/AddCompany", {
  args: { name: Schema.String, orgCode: OrgCodeSchema },
  success: CompanyAdditionMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const companyChanged = yield* CompanyChangedSignal;
      return ({ name, orgCode }) =>
        companyChanged
          .raisedIfPageLeft(
            client.company.add({ payload: { name, org_code: orgCode } }),
            () => true,
          )
          .pipe(
            Effect.as(CompanyAdditionMessage.SucceededAddCompany({ companyName: name })),
            messageOnFailure({
              failure: AddCompanyFailure,
              asUnexpected: [],
              toMessage: (failure) => CompanyAdditionMessage.FailedAddCompany({ failure }),
            }),
          );
    }),
  );
}

const NAME_FIELD = { id: "add-company-name", label: "事業所名" } as const;

const focusCompanyName = focusField(NAME_FIELD.id);

const ADD_FAILURE_TEXTS = transportOutcomeTexts("事業所の作成に失敗しました。");

const ORG_CODE_OPTIONS = orgCodeOptionsIn(["CORPORATE", "PERSONAL"]);

const emptyDraft: Draft = {
  name: "",
  orgCode: "CORPORATE",
  showsRequiredErrors: false,
  maybeRejection: Option.none(),
};

const Nothing = Schema.Null;

const CompanyAdditionModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({ target: Nothing, draft: Draft, submitted: Nothing }),
});
type CompanyAdditionModel = typeof CompanyAdditionModel.Type;

type SubmitCommand = typeof focusCompanyName | ReturnType<typeof AddCompany.make>;

const addCompanyFormView = (
  h: Html.H<CompanyAdditionMessage>,
  draft: Draft,
  state: Readonly<{ isSubmitting: boolean; isBlocked: boolean }>,
): View.Element<CompanyAdditionMessage> => {
  const submission = submissionOf(state.isSubmitting, draft.maybeRejection);
  return formView(h, {
    onSubmit: CompanyAdditionMessage.SubmittedAddCompanyForm(),
    layout: "space-y-4",
    ariaLabel: "事業所追加フォーム",
    children: [
      inputView(h, {
        ...NAME_FIELD,
        type: "text",
        value: draft.name,
        onInput: (value) => CompanyAdditionMessage.UpdatedName({ value }),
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
      }),
      radioFieldsetView(h, {
        id: "add-org-code",
        legend: "事業形態",
        name: "add-org-code",
        options: ORG_CODE_OPTIONS,
        selected: draft.orgCode,
        onSelect: (orgCode) => CompanyAdditionMessage.SelectedOrgCode({ orgCode }),
        isDisabled: state.isSubmitting,
      }),
      maybeAlertTextView(h, draft.maybeRejection),
      dialogFooterView(h, [
        buttonView(h, {
          label: "作成する",
          type: "submit",
          look: "primaryInline",
          submission,
          isBlocked: state.isBlocked,
        }),
      ]),
    ],
  });
};

export const CompanyAdditionNoDeps = Html.component({
  name: "CompanyAddition",
  model: CompanyAdditionModel,
  message: CompanyAdditionMessage,
  events: CompanyAdditionEvents,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ confirmation }: CompanyAdditionModel) =>
        ConfirmationDialog.isSubmitting(confirmation),
    },
  },
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    ClickedAddCompany: ($) =>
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
    UpdatedName: ($, { value }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({
          ...draft,
          name: value,
        })),
        (confirmation) => $.evolve({ confirmation }),
      ),
    SelectedOrgCode: ($, { orgCode }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({ ...draft, orgCode })),
        (confirmation) => $.evolve({ confirmation }),
      ),
    SubmittedAddCompanyForm: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.confirm<null, Draft, null, SubmitCommand>(
          $.model.confirmation,
          ({ draft }) => {
            const name = String.trim(draft.name);
            const isNameMissing = isBlank(name);
            return isNameMissing || $.reads.operations.isCompanyChanging
              ? revise({
                  draft: {
                    ...draft,
                    showsRequiredErrors: draft.showsRequiredErrors || isNameMissing,
                  },
                  commands: isNameMissing ? [focusCompanyName] : [],
                })
              : submit({
                  draft: { ...draft, showsRequiredErrors: false, maybeRejection: Option.none() },
                  submitted: null,
                  commands: [AddCompany.make({ name, orgCode: draft.orgCode })],
                });
          },
        ),
        (confirmation) => $.evolve({ confirmation }),
      ),
    SucceededAddCompany: ($, { companyName }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen(
          $.model.confirmation,
          CompanyAdditionEvents.AddedCompany({ companyName }),
          returnFocusToOpener,
        ),
        (confirmation) => $.evolve({ confirmation }),
        (event) => event,
      ),
    FailedAddCompany: ($, { failure }) =>
      Option.getOrElse(
        ConfirmationDialog.whileSubmitting($.model.confirmation, () =>
          failure === "Unauthorized"
            ? $.emit(CompanyAdditionEvents.RequiredSignIn())
            : ConfirmationDialog.stepped(
                ConfirmationDialog.returnToConfirming($.model.confirmation, (draft) => ({
                  ...draft,
                  maybeRejection: Option.some(ADD_FAILURE_TEXTS[failure]),
                })),
                (confirmation) => $.evolve({ confirmation }),
              ),
        ),
        () => $.model,
      ),
  },
  view: (h, { confirmation }) =>
    View.build(h.div.class("shrink-0"), [
      buttonView(h, {
        label: "事業所を追加",
        type: "button",
        look: "primarySmall",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: CompanyAdditionMessage.ClickedAddCompany(),
        icon: Plus,
      }),
      ConfirmationDialog.view(h, confirmation, {
        key: "add-company",
        title: "事業所を追加",
        description:
          "新しい事業所を作成します。作成後は自動でこの事業所に切り替わり、あなたがオーナーになります。",
        body: Option.match(ConfirmationDialog.contextOf(confirmation), {
          onNone: () => [],
          onSome: ({ draft }) => [
            addCompanyFormView(h, draft, {
              isSubmitting: ConfirmationDialog.isSubmitting(confirmation),
              isBlocked: h.reads.operations.isCompanyChanging,
            }),
          ],
        }),
        onRequestClose: CompanyAdditionMessage.RequestedClose(),
        onClosed: CompanyAdditionMessage.SettledClose(),
      }),
    ]),
});

export const CompanyAddition = CompanyAdditionNoDeps.pipe(Component.provide(AddCompany.layer));
