import { Effect, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { announcedChanges } from "../account/announced-changes";
import { PageOperations } from "../account/page-operations";
import { type FailureMessages, transportOutcomeTexts } from "../shared/failure-message";
import { contractFailure, messageOnFailure } from "../shared/spa-contract-failure";
import type { DeclaredFailure } from "../shared/spa-http-client";
import { Submission, submissionWhile } from "../shared/submission";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, submit } from "../shared/ui/confirmation-dialog";
import { dialogFooterView } from "../shared/ui/dialog-view";
import { returnFocusToOpener } from "../shared/ui/focus-after-close";
import { NoticeTone } from "../shared/ui/toast-view";

const DeleteCompanyFailure = contractFailure(["Forbidden", "LastOwner", "Unauthorized"]);

export const CompanyDeletionMessage = UiSchema.TaggedEnum({
  ...ConfirmationDialog.closeMessages,
  ClickedDeleteCompany: {},
  ClickedConfirmDeletion: {},
  SucceededDeleteCompany: { companyName: Schema.String },
  FailedDeleteCompany: { failure: DeleteCompanyFailure },
});
type CompanyDeletionMessage = typeof CompanyDeletionMessage.Type;

export const CompanyDeletionEvents = UiSchema.TaggedEnum({
  DeletedCompany: { companyName: Schema.String },
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
});

const DELETE_FAILED = "事業所の削除に失敗しました。";

const DECLARED_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"company", "delete">> = {
  Forbidden: "この事業所を削除する権限がないか、既に削除されています。",
  LastOwner: DELETE_FAILED,
};

const FAILURE_MESSAGES = { ...DECLARED_FAILURE_MESSAGES, ...transportOutcomeTexts(DELETE_FAILED) };

export class DeleteCompany extends Command.Service<DeleteCompany>()("company/DeleteCompany", {
  args: { companyId: Schema.String, companyName: Schema.String },
  success: Schema.Union([CompanyDeletionMessage, Component.Noop]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const changes = yield* announcedChanges;
      return ({ companyId, companyName }) =>
        changes.company
          .delete(
            { params: { companyId } },
            CompanyDeletionMessage.SucceededDeleteCompany({ companyName }),
          )
          .pipe(
            messageOnFailure({
              failure: DeleteCompanyFailure,
              asUnexpected: [],
              toMessage: (failure) => CompanyDeletionMessage.FailedDeleteCompany({ failure }),
            }),
          );
    }),
  );
}

const Nothing = Schema.Null;

const CompanyDeletionModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({ target: Nothing, draft: Nothing, submitted: Nothing }),
});
type CompanyDeletionModel = typeof CompanyDeletionModel.Type;

const CompanyDeletionProps = Schema.Struct({
  companyId: Schema.String,
  companyName: Schema.String,
  isLastCompany: Schema.Boolean,
  isSaving: Schema.Boolean,
});

const dialogBodyView = (
  h: Html.H<CompanyDeletionMessage>,
  state: Readonly<{ isLastCompany: boolean; isSubmitting: boolean; isBlocked: boolean }>,
): View.Children<CompanyDeletionMessage, never> => [
  state.isLastCompany &&
    h.p
      .class("text-sm font-medium text-destructive")
      .children("これは最後の所属事業所です。削除するとアカウントも閉じられ、ログアウトされます。"),
  dialogFooterView(h, [
    buttonView(h, {
      label: "キャンセル",
      type: "button",
      look: "outlineInline",
      submission: Submission.Idle(),
      isBlocked: state.isSubmitting,
      onClick: CompanyDeletionMessage.RequestedCloseConfirmation(),
    }),
    buttonView(h, {
      label: "削除する",
      type: "button",
      look: "destructive",
      submission: submissionWhile(state.isSubmitting),
      isBlocked: state.isBlocked,
      onClick: CompanyDeletionMessage.ClickedConfirmDeletion(),
    }),
  ]),
];

export const CompanyDeletionNoDeps = Html.component({
  name: "CompanyDeletion",
  props: CompanyDeletionProps,
  model: CompanyDeletionModel,
  message: CompanyDeletionMessage,
  events: CompanyDeletionEvents,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ confirmation }: CompanyDeletionModel) =>
        ConfirmationDialog.isSubmitting(confirmation),
    },
  },
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    ClickedDeleteCompany: ($) =>
      ConfirmationDialog.isSubmitting($.model.confirmation)
        ? $.model
        : ConfirmationDialog.open($, { target: null, draft: null }),
    ClickedConfirmDeletion: ($) =>
      $.props.isSaving || $.reads.operations.isCompanyChanging
        ? $.model
        : ConfirmationDialog.confirm($, ({ draft }) =>
            submit({
              draft,
              submitted: null,
              commands: [
                DeleteCompany.make({
                  companyId: $.props.companyId,
                  companyName: $.props.companyName,
                }),
              ],
            }),
          ),
    SucceededDeleteCompany: ($, { companyName }) =>
      ConfirmationDialog.closeThen(
        $,
        CompanyDeletionEvents.DeletedCompany({ companyName }),
        returnFocusToOpener,
      ),
    FailedDeleteCompany: ($, { failure }) =>
      ConfirmationDialog.whileSubmitting($, () =>
        failure === "Unauthorized"
          ? $.emit(CompanyDeletionEvents.RequiredSignIn())
          : ConfirmationDialog.closeThen(
              $,
              CompanyDeletionEvents.Notified({ tone: "Error", text: FAILURE_MESSAGES[failure] }),
              returnFocusToOpener,
            ),
      ),
  },
  view: (h, { confirmation }) => {
    const { companyName, isLastCompany, isSaving } = h.props;
    const isBlocked = isSaving || h.reads.operations.isCompanyChanging;
    return View.build(h.section.class("rounded-md border border-destructive/40"), [
      h.header
        .class("border-b border-destructive/40 bg-destructive/10 px-6 py-4")
        .children(h.h2.class("font-semibold text-destructive").children("事業所を削除")),
      View.build(h.div.class("flex items-center justify-between gap-4 p-6"), [
        h.p
          .class("text-sm text-muted-foreground")
          .children("削除すると、この事業所はメンバーの一覧から外れます。"),
        buttonView(h, {
          label: "削除する",
          type: "button",
          look: "destructive",
          submission: Submission.Idle(),
          isBlocked,
          onClick: CompanyDeletionMessage.ClickedDeleteCompany(),
        }),
        ConfirmationDialog.view(h, confirmation, {
          key: "company-deletion",
          title: "事業所削除の確認",
          description: `「${companyName}」を削除します。この操作は元に戻せません。`,
          body: dialogBodyView(h, {
            isLastCompany,
            isSubmitting: ConfirmationDialog.isSubmitting(confirmation),
            isBlocked,
          }),
        }),
      ]),
    ]);
  },
});

export const CompanyDeletion = CompanyDeletionNoDeps.pipe(Component.provide(DeleteCompany.layer));
