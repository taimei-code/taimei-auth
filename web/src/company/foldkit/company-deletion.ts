import { Effect, Option, Schema } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";

import { type FailureMessages, transportOutcomeTexts } from "../../shared/failure-message";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { type DeclaredFailure, SpaHttpClient } from "../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../shared/foldkit/submission";
import { buttonView } from "../../shared/foldkit/ui/button-view";
import {
  ConfirmationDialog,
  confirmationFoldsOf,
  Nothing,
  nothing,
  submit,
} from "../../shared/foldkit/ui/confirmation-dialog";
import { returnFocusToOpener } from "../../shared/foldkit/ui/focus-after-close";
import { Dialog, dialogFooterView } from "../../shared/foldkit/ui/dialog-view";
import { NoticeTone } from "../../shared/foldkit/ui/toast-view";

const DeleteCompanyFailure = contractFailure(["Forbidden", "LastOwner", "Unauthorized"]);
type DeleteCompanyFailure = typeof DeleteCompanyFailure.Type;

export const OutMessage = defineMessageUnion({
  DeletedCompany: { companyName: Schema.String },
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
});
export type OutMessage = typeof OutMessage.Type;

export const Model = Schema.Struct({
  visit: Schema.Int,
  companyId: Schema.String,
  confirmation: ConfirmationDialog.Model({
    target: Nothing,
    draft: Nothing,
    submitted: Nothing,
    report: OutMessage,
  }),
});
export type Model = typeof Model.Type;

export const Message = defineMessageUnion({
  ClickedDeleteCompany: {},
  ClickedCancelDeletion: {},
  ClickedConfirmDeletion: { companyName: Schema.String },
  GotDialogMessage: { message: Dialog.Message },
  SucceededDeleteCompany: { visit: Schema.Int, companyName: Schema.String },
  SucceededDeleteLastCompany: {},
  FailedDeleteCompany: { visit: Schema.Int, failure: DeleteCompanyFailure },
});
export type Message = typeof Message.Type;

const isDeletedCompany = Schema.is(Message.SucceededDeleteCompany);

export const visitOfCompanyChange = (message: Message): Option.Option<number> =>
  isDeletedCompany(message) ? Option.some(message.visit) : Option.none();

type ViewInputs = Readonly<{
  companyName: string;
  isLastCompany: boolean;
  isBlocked: boolean;
}>;

const DELETE_FAILED = "事業所の削除に失敗しました。";

const DECLARED_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"company", "delete">> = {
  Forbidden: "この事業所を削除する権限がないか、既に削除されています。",
  LastOwner: DELETE_FAILED,
};

const FAILURE_MESSAGES = { ...DECLARED_FAILURE_MESSAGES, ...transportOutcomeTexts(DELETE_FAILED) };

export const DeleteCompany = Command.define("DeleteCompany", {
  args: { visit: Schema.Int, companyId: Schema.String, companyName: Schema.String },
  messages: [
    Message.SucceededDeleteCompany,
    Message.SucceededDeleteLastCompany,
    Message.FailedDeleteCompany,
  ],
  execute: ({ visit, companyId, companyName }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const { account_deleted } = yield* client.company.delete({ params: { companyId } });
      return account_deleted
        ? Message.SucceededDeleteLastCompany()
        : Message.SucceededDeleteCompany({ visit, companyName });
    }).pipe(
      messageOnFailure({
        failure: DeleteCompanyFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedDeleteCompany({ visit, failure }),
      }),
    ),
});

const DIALOG_ID = "company-deletion-dialog";

export const init = (start: Readonly<{ visit: number; companyId: string }>): Model => ({
  ...start,
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

export const { isSubmitting } = confirmationFolds;

const forThisVisit = (model: Model, visit: number, next: () => UpdateReturn): UpdateReturn =>
  visit === model.visit ? next() : { model };

const failDeletion = (model: Model, failure: DeleteCompanyFailure): UpdateReturn =>
  failure === "Unauthorized"
    ? { model, outMessage: OutMessage.RequiredSignIn() }
    : confirmationFolds.closeThen(
        model,
        OutMessage.Notified({ tone: "Error", text: FAILURE_MESSAGES[failure] }),
        returnFocusToOpener,
      );

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedDeleteCompany: () =>
      isSubmitting(model)
        ? { model }
        : confirmationFolds.open(model, { target: nothing, draft: nothing }),
    ClickedCancelDeletion: () => confirmationFolds.cancel(model),
    ClickedConfirmDeletion: ({ companyName }) =>
      confirmationFolds.confirm(model, ({ draft }) =>
        submit({
          draft,
          submitted: nothing,
          commands: [
            DeleteCompany({ visit: model.visit, companyId: model.companyId, companyName }),
          ],
        }),
      ),
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    SucceededDeleteCompany: ({ visit, companyName }) =>
      forThisVisit(model, visit, () =>
        confirmationFolds.closeThen(
          model,
          OutMessage.DeletedCompany({ companyName }),
          returnFocusToOpener,
        ),
      ),
    SucceededDeleteLastCompany: () => ({ model }),
    FailedDeleteCompany: ({ visit, failure }) =>
      forThisVisit(model, visit, () => failDeletion(model, failure)),
  });

const dialogBodyView = (
  model: Model,
  { companyName, isLastCompany, isBlocked }: ViewInputs,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  ...(isLastCompany
    ? [
        h.p(
          [h.Class("text-sm font-medium text-destructive")],
          ["これは最後の所属事業所です。削除するとアカウントも閉じられ、ログアウトされます。"],
        ),
      ]
    : []),
  dialogFooterView(
    [
      buttonView(
        {
          label: "キャンセル",
          type: "button",
          look: "outlineInline",
          submission: Submission.Idle(),
          isBlocked: isSubmitting(model),
          onClick: Message.ClickedCancelDeletion(),
        },
        h,
      ),
      buttonView(
        {
          label: "削除する",
          type: "button",
          look: "destructive",
          submission: submissionWhile(isSubmitting(model)),
          isBlocked,
          onClick: Message.ClickedConfirmDeletion({ companyName }),
        },
        h,
      ),
    ],
    h,
  ),
];

export const view = Submodel.defineView<Model, Message, ViewInputs>((model, viewInputs, h) =>
  h.section(
    [h.Class("rounded-md border border-destructive/40")],
    [
      h.header(
        [h.Class("border-b border-destructive/40 bg-destructive/10 px-6 py-4")],
        [h.h2([h.Class("font-semibold text-destructive")], ["事業所を削除"])],
      ),
      h.div(
        [h.Class("flex items-center justify-between gap-4 p-6")],
        [
          h.p(
            [h.Class("text-sm text-muted-foreground")],
            ["削除すると、この事業所はメンバーの一覧から外れます。"],
          ),
          buttonView(
            {
              label: "削除する",
              type: "button",
              look: "destructive",
              submission: Submission.Idle(),
              isBlocked: viewInputs.isBlocked,
              onClick: Message.ClickedDeleteCompany(),
            },
            h,
          ),
          confirmationFolds.view(
            model,
            {
              title: "事業所削除の確認",
              description: `「${viewInputs.companyName}」を削除します。この操作は元に戻せません。`,
              body: dialogBodyView(model, viewInputs, h),
            },
            h,
          ),
        ],
      ),
    ],
  ),
);
