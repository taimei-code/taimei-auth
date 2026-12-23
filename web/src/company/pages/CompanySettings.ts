import { Effect, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { OrgCodeSchema } from "@core/company/company-contract";

import {
  accountPageHeaderView,
  listEmptyView,
  separatorView,
} from "../../account/account-page-header-view";
import { CompanyChangedSignal } from "../../account/company-changed-signal";
import {
  CompanyMemberships,
  maybeCurrentMembership,
  type Membership,
  membershipsOf,
  type RefreshTexts,
  unavailableView,
  unselectedView,
} from "../../account/current-company";
import { CompanySettingsPage, CompanySettingsPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { type FailureMessages, transportOutcomeTexts } from "../../shared/failure-message";
import { focusField } from "../../shared/focus-field";
import { isBlank, maybeFieldError } from "../../shared/required-field";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { type DeclaredFailure, SpaHttpClient } from "../../shared/spa-http-client";
import { isSubmitting, Submission } from "../../shared/submission";
import { buttonView } from "../../shared/ui/button-view";
import { formView } from "../../shared/ui/form-view";
import { inputView } from "../../shared/ui/input-view";
import { radioFieldsetView } from "../../shared/ui/radio-fieldset-view";
import { NoticeTone } from "../../shared/ui/toast-view";
import { CompanyDeletion } from "../company-deletion";
import { orgCodeOptionsIn } from "../org-code-options";

const CompanySettingsModel = Schema.Struct({
  maybeNameDraft: Schema.Option(Schema.String),
  maybeOrgCodeDraft: Schema.Option(OrgCodeSchema),
  save: Submission,
  showsRequiredErrors: Schema.Boolean,
});
type CompanySettingsModel = typeof CompanySettingsModel.Type;

const UpdateCompanyFailure = contractFailure(["Forbidden", "NotFound", "Unauthorized"]);

export const CompanySettingsMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  SelectedOrgCode: { orgCode: OrgCodeSchema },
  SubmittedCompanyForm: {},
  SucceededUpdateCompany: {},
  FailedUpdateCompany: { failure: UpdateCompanyFailure },
  DeletedCompany: { companyName: Schema.String },
  NotifiedDeletion: { tone: NoticeTone, text: Schema.String },
  RequiredSignInDeletion: {},
});
type CompanySettingsMessage = typeof CompanySettingsMessage.Type;

const UPDATE_FAILED = "更新に失敗しました。";

const DECLARED_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"company", "update">> = {
  Forbidden: "編集する権限がありません。",
  NotFound: UPDATE_FAILED,
};

const FAILURE_MESSAGES = { ...DECLARED_FAILURE_MESSAGES, ...transportOutcomeTexts(UPDATE_FAILED) };

const AFTER_UPDATE: RefreshTexts = {
  maybeDoneText: Option.some("事業所情報を更新しました。"),
  actionText: "事業所情報を更新しました",
};

const NAME_FIELD = { id: "company-name", label: "事業所名" } as const;

const focusCompanyName = focusField(NAME_FIELD.id);

const ORG_CODE_OPTIONS = orgCodeOptionsIn(OrgCodeSchema.literals);

export class UpdateCompany extends Command.Service<UpdateCompany>()("company/UpdateCompany", {
  args: { companyId: Schema.String, name: Schema.String, orgCode: OrgCodeSchema },
  success: CompanySettingsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const companyChanged = yield* CompanyChangedSignal;
      return ({ companyId, name, orgCode }) =>
        companyChanged
          .raisedIfPageLeft(
            client.company.update({ params: { companyId }, payload: { name, org_code: orgCode } }),
            () => true,
          )
          .pipe(
            Effect.as(CompanySettingsMessage.SucceededUpdateCompany()),
            messageOnFailure({
              failure: UpdateCompanyFailure,
              asUnexpected: [],
              toMessage: (failure) => CompanySettingsMessage.FailedUpdateCompany({ failure }),
            }),
          );
    }),
  );
}

type EditedCompany = Pick<Membership, "companyId" | "companyName" | "orgCode">;

const maybeEditedCompany = (
  companyMemberships: CompanyMemberships,
  { maybeNameDraft, maybeOrgCodeDraft }: CompanySettingsModel,
): Option.Option<EditedCompany> =>
  Option.map(
    Option.filter(maybeCurrentMembership(companyMemberships), ({ role }) => role === "OWNER"),
    ({ companyId, companyName, orgCode }) => ({
      companyId,
      companyName: Option.getOrElse(maybeNameDraft, () => companyName),
      orgCode: Option.getOrElse(maybeOrgCodeDraft, () => orgCode),
    }),
  );

const readOnlyView = (
  h: Html.H<CompanySettingsMessage>,
  companyMemberships: CompanyMemberships,
): View.Element<CompanySettingsMessage> => {
  const notOwner = () => listEmptyView(h, "事業所設定の編集はオーナーのみ可能です。");
  return CompanyMemberships.match(companyMemberships, {
    Unavailable: ({ failure }) => unavailableView(h, failure),
    Unselected: () => unselectedView(h),
    NoCompany: notOwner,
    Current: notOwner,
  });
};

const companyFormView = (
  h: Html.H<CompanySettingsMessage>,
  company: EditedCompany,
  { save, showsRequiredErrors }: CompanySettingsModel,
  isCompanyChanging: boolean,
): View.Element<CompanySettingsMessage> =>
  formView(h, {
    onSubmit: CompanySettingsMessage.SubmittedCompanyForm(),
    layout: "max-w-md space-y-4",
    children: [
      inputView(h, {
        ...NAME_FIELD,
        type: "text",
        value: company.companyName,
        onInput: (value) => CompanySettingsMessage.UpdatedName({ value }),
        submission: save,
        placeholder: "",
        autocomplete: "organization",
        maxLength: 100,
        enterKeyHint: "done",
        maybeErrorMessage: maybeFieldError(showsRequiredErrors, {
          ...NAME_FIELD,
          value: company.companyName,
        }),
      }),
      radioFieldsetView(h, {
        id: "org_code",
        legend: "事業形態",
        name: "org_code",
        options: ORG_CODE_OPTIONS,
        selected: company.orgCode,
        onSelect: (orgCode) => CompanySettingsMessage.SelectedOrgCode({ orgCode }),
        isDisabled: isSubmitting(save),
      }),
      buttonView(h, {
        label: "保存",
        type: "submit",
        look: "primaryInline",
        submission: save,
        isBlocked: isCompanyChanging,
      }),
    ],
  });

export const CompanySettingsNoDeps = Html.component({
  name: "CompanySettings",
  props: CompanySettingsPage.props,
  model: CompanySettingsModel,
  message: CompanySettingsMessage,
  events: CompanySettingsPage.events,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ save }: CompanySettingsModel) => isSubmitting(save),
    },
  },
}).make({
  init: () => ({
    maybeNameDraft: Option.none(),
    maybeOrgCodeDraft: Option.none(),
    save: Submission.Idle(),
    showsRequiredErrors: false,
  }),
  update: {
    UpdatedName: ($, { value }) =>
      isSubmitting($.model.save) ? $.model : $.evolve({ maybeNameDraft: Option.some(value) }),
    SelectedOrgCode: ($, { orgCode }) =>
      isSubmitting($.model.save) ? $.model : $.evolve({ maybeOrgCodeDraft: Option.some(orgCode) }),
    SubmittedCompanyForm: ($) =>
      Option.match(maybeEditedCompany($.props.companyMemberships, $.model), {
        onNone: () => $.model,
        onSome: ({ companyId, companyName, orgCode }) => {
          if (isSubmitting($.model.save)) {
            return $.model;
          }
          const name = String.trim(companyName);
          if (isBlank(name)) {
            return $.evolve({ showsRequiredErrors: true }).run(focusCompanyName);
          }
          return $.reads.operations.isCompanyChanging
            ? $.model
            : $.evolve({ save: Submission.Submitting(), showsRequiredErrors: false }).run(
                UpdateCompany.make({ companyId, name, orgCode }),
              );
        },
      }),
    SucceededUpdateCompany: ($) =>
      isSubmitting($.model.save)
        ? $.evolve({ save: Submission.Idle() }).emit(
            CompanySettingsPageEvents.UpdatedCompanyState({ texts: AFTER_UPDATE }),
          )
        : $.model,
    FailedUpdateCompany: ($, { failure }) =>
      isSubmitting($.model.save)
        ? $.evolve({ save: Submission.Idle() }).emit(
            failure === "Unauthorized"
              ? CompanySettingsPageEvents.RequiredSignIn()
              : CompanySettingsPageEvents.Notified({
                  tone: "Error",
                  text: FAILURE_MESSAGES[failure],
                }),
          )
        : $.model,
    DeletedCompany: ($, { companyName }) =>
      $.emit(CompanySettingsPageEvents.DeletedCompany({ companyName })),
    NotifiedDeletion: ($, { tone, text }) =>
      $.emit(CompanySettingsPageEvents.Notified({ tone, text })),
    RequiredSignInDeletion: ($) => $.emit(CompanySettingsPageEvents.RequiredSignIn()),
  },
  view: (h, model) => {
    const { companyMemberships } = h.props;
    return Option.match(
      Option.all([
        maybeEditedCompany(companyMemberships, model),
        maybeCurrentMembership(companyMemberships),
      ]),
      {
        onNone: () => readOnlyView(h, companyMemberships),
        onSome: ([edited, { companyId, companyName }]) =>
          View.build(h.div, [
            accountPageHeaderView(h, "事業所設定", "事業所名と事業形態の編集"),
            companyFormView(h, edited, model, h.reads.operations.isCompanyChanging),
            separatorView(h, "my-10"),
            CompanyDeletion(h, {
              props: {
                companyId,
                companyName,
                isLastCompany: membershipsOf(companyMemberships).length <= 1,
                isSaving: isSubmitting(model.save),
              },
              onEmit: {
                DeletedCompany: (deleted) =>
                  CompanySettingsMessage.DeletedCompany({ companyName: deleted.companyName }),
                Notified: ({ tone, text }) =>
                  CompanySettingsMessage.NotifiedDeletion({ tone, text }),
                RequiredSignIn: () => CompanySettingsMessage.RequiredSignInDeletion(),
              },
            }),
          ]),
      },
    );
  },
});

export const CompanySettings = CompanySettingsNoDeps.pipe(Component.provide(UpdateCompany.layer));
