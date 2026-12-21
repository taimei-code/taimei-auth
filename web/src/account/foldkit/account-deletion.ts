import { Effect, Option, Schema } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { Trash2 } from "lucide";

import { signOut } from "../../auth/sign-out";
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
import { Dialog, dialogFooterView } from "../../shared/foldkit/ui/dialog-view";

const DeleteAccountFailure = contractFailure(["LastOwner", "NotFound", "Unauthorized"]);
type DeleteAccountFailure = typeof DeleteAccountFailure.Type;

export const OutMessage = defineMessageUnion({
  RequiredSignIn: {},
});
export type OutMessage = typeof OutMessage.Type;

export const Model = Schema.Struct({
  visit: Schema.Int,
  confirmation: ConfirmationDialog.Model({
    target: Nothing,
    draft: Nothing,
    submitted: Nothing,
    report: Schema.Never,
  }),
  maybeFailureText: Schema.Option(Schema.String),
});
export type Model = typeof Model.Type;

export const Message = defineMessageUnion({
  ClickedDeleteAccount: {},
  ClickedCancelDeletion: {},
  ClickedConfirmDeletion: {},
  GotDialogMessage: { message: Dialog.Message },
  SucceededDeleteAccount: { visit: Schema.Int },
  FailedDeleteAccount: { visit: Schema.Int, failure: DeleteAccountFailure },
});
export type Message = typeof Message.Type;

const DELETE_FAILED = "退会処理に失敗しました";

const DECLARED_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"account", "deleteAccount">> = {
  LastOwner: "所有者として残っている事業所があります。先に委譲または削除してください。",
  NotFound: DELETE_FAILED,
};

const FAILURE_MESSAGES = { ...DECLARED_FAILURE_MESSAGES, ...transportOutcomeTexts(DELETE_FAILED) };

export const DeleteAccount = Command.define("DeleteAccount", {
  args: { visit: Schema.Int },
  messages: [Message.SucceededDeleteAccount, Message.FailedDeleteAccount],
  execute: ({ visit }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.account.deleteAccount();
      yield* Effect.promise(() => signOut());
      return Message.SucceededDeleteAccount({ visit });
    }).pipe(
      messageOnFailure({
        failure: DeleteAccountFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedDeleteAccount({ visit, failure }),
      }),
    ),
});

const DIALOG_ID = "account-deletion-dialog";

export const init = (visit: number): Model => ({
  visit,
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
  maybeFailureText: Option.none(),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

export const { isSubmitting } = confirmationFolds;

const forThisVisit = (model: Model, visit: number, next: () => UpdateReturn): UpdateReturn =>
  visit === model.visit ? next() : { model };

const failDeletion = (model: Model, failure: DeleteAccountFailure): UpdateReturn =>
  failure === "Unauthorized"
    ? { model, outMessage: OutMessage.RequiredSignIn() }
    : confirmationFolds.closeQuietly({
        ...model,
        maybeFailureText: Option.some(FAILURE_MESSAGES[failure]),
      });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedDeleteAccount: () =>
      confirmationFolds.open(model, {
        model: { ...model, maybeFailureText: Option.none() },
        target: nothing,
        draft: nothing,
      }),
    ClickedCancelDeletion: () => confirmationFolds.cancel(model),
    ClickedConfirmDeletion: () =>
      confirmationFolds.confirm(model, ({ draft }) =>
        submit({
          draft,
          submitted: nothing,
          commands: [DeleteAccount({ visit: model.visit })],
        }),
      ),
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    SucceededDeleteAccount: () => ({ model }),
    FailedDeleteAccount: ({ visit, failure }) =>
      forThisVisit(model, visit, () =>
        confirmationFolds.whileSubmitting(model, () => failDeletion(model, failure)),
      ),
  });

const maybeFailureTextAfterClose = (model: Model): Option.Option<string> =>
  confirmationFolds.isVisible(model) ? Option.none() : model.maybeFailureText;

const confirmFooterView = (model: Model, h: HtmlBuilder<Message>): Html =>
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
          label: "退会を確定する",
          type: "button",
          look: "destructive",
          submission: submissionWhile(isSubmitting(model)),
          isBlocked: false,
          onClick: Message.ClickedConfirmDeletion(),
        },
        h,
      ),
    ],
    h,
  );

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.section(
    [h.Class("rounded-md border border-destructive/40")],
    [
      h.header(
        [h.Class("border-b border-destructive/40 bg-destructive/10 px-6 py-4")],
        [h.h2([h.Class("font-semibold text-destructive")], ["危険な操作"])],
      ),
      h.div(
        [h.Class("flex items-center justify-between gap-4 p-6")],
        [
          h.div(
            [],
            [
              h.p([h.Class("font-medium")], ["アカウントを削除"]),
              h.p(
                [h.Class("mt-1 text-sm text-muted-foreground")],
                ["すべてのデータが削除され、復元できません。"],
              ),
              ...Option.match(maybeFailureTextAfterClose(model), {
                onNone: () => [],
                onSome: (failureMessage) => [
                  h.p(
                    [h.Role("alert"), h.Class("mt-2 text-sm text-destructive")],
                    [failureMessage],
                  ),
                ],
              }),
            ],
          ),
          buttonView(
            {
              label: "退会する",
              type: "button",
              look: "destructive",
              submission: Submission.Idle(),
              isBlocked: false,
              onClick: Message.ClickedDeleteAccount(),
              icon: Trash2,
            },
            h,
          ),
          confirmationFolds.view(
            model,
            {
              title: "退会の確認",
              description: "本当にアカウントを削除しますか? この操作は取り消せません。",
              body: [confirmFooterView(model, h)],
            },
            h,
          ),
        ],
      ),
    ],
  ),
);
