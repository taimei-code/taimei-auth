import { Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2 } from "lucide";

import { type FailureMessages, failureTexts } from "../shared/failure-message";
import { contractFailure, messageOnFailure } from "../shared/spa-contract-failure";
import type { DeclaredFailure } from "../shared/spa-http-client";
import { Submission } from "../shared/submission";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, submit } from "../shared/ui/confirmation-dialog";
import { announcedChanges } from "./announced-changes";

const DeleteAccountFailure = contractFailure(["LastOwner", "NotFound", "Unauthorized"]);

const AccountDeletionMessage = UiSchema.TaggedEnum({
  ...ConfirmationDialog.closeMessages,
  ClickedDeleteAccount: {},
  ClickedConfirmDeletion: {},
  FailedDeleteAccount: { failure: DeleteAccountFailure },
});

type AccountDeletionMessage = typeof AccountDeletionMessage.Type;

export const AccountDeletionEvents = UiSchema.TaggedEnum({ RequiredSignIn: {} });

const DELETE_FAILED = "退会処理に失敗しました";

const FAILURE_MESSAGES = failureTexts<FailureMessages<DeclaredFailure<"account", "deleteAccount">>>(
  DELETE_FAILED,
  {
    LastOwner: "所有者として残っている事業所があります。先に委譲または削除してください。",
    NotFound: DELETE_FAILED,
  },
);

class DeleteAccount extends Command.Service<DeleteAccount>()("account/DeleteAccount", {
  success: Schema.Union([AccountDeletionMessage, Component.Noop]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const changes = yield* announcedChanges;
      return () =>
        changes.account.deleteAccount().pipe(
          Effect.as(Component.noop),
          messageOnFailure({
            failure: DeleteAccountFailure,
            toMessage: (failure) => AccountDeletionMessage.FailedDeleteAccount({ failure }),
          }),
        );
    }),
  );
}

const Nothing = Schema.Null;

const AccountDeletionModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({ target: Nothing, draft: Nothing, submitted: Nothing }),
  maybeFailureText: Schema.Option(Schema.String),
});
type AccountDeletionModel = typeof AccountDeletionModel.Type;

const maybeFailureTextAfterClose = (model: AccountDeletionModel): Option.Option<string> =>
  Option.match(ConfirmationDialog.contextOf(model.confirmation), {
    onNone: () => model.maybeFailureText,
    onSome: () => Option.none(),
  });

const AccountDeletionNoDeps = Html.component({
  name: "AccountDeletion",
  model: AccountDeletionModel,
  message: AccountDeletionMessage,
  events: AccountDeletionEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init, maybeFailureText: Option.none() }),
  update: {
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    ClickedDeleteAccount: ($) =>
      ConfirmationDialog.open($, { target: null, draft: null }).evolve({
        maybeFailureText: Option.none(),
      }),
    ClickedConfirmDeletion: ($) =>
      ConfirmationDialog.confirm($, ({ draft }) =>
        submit({ draft, submitted: null, commands: [DeleteAccount.make()] }),
      ),
    FailedDeleteAccount: ($, { failure }) =>
      ConfirmationDialog.whileSubmitting($, () =>
        failure === "Unauthorized"
          ? $.emit(AccountDeletionEvents.RequiredSignIn())
          : ConfirmationDialog.closeQuietly($).evolve({
              maybeFailureText: Option.some(FAILURE_MESSAGES[failure]),
            }),
      ),
  },
  view: (h, model) =>
    View.build(h.section.class("rounded-md border border-destructive/40"), [
      h.header
        .class("border-b border-destructive/40 bg-destructive/10 px-6 py-4")
        .children(h.h2.class("font-semibold text-destructive").children("危険な操作")),
      View.build(h.div.class("flex items-center justify-between gap-4 p-6"), [
        View.build(h.div, [
          h.p.class("font-medium").children("アカウントを削除"),
          h.p
            .class("mt-1 text-sm text-muted-foreground")
            .children("すべてのデータが削除され、復元できません。"),
          Option.match(maybeFailureTextAfterClose(model), {
            onNone: () => undefined,
            onSome: (text) =>
              h.p.attr("role", "alert").class("mt-2 text-sm text-destructive").children(text),
          }),
        ]),
        buttonView(h, {
          label: "退会する",
          type: "button",
          look: "destructive",
          submission: Submission.Idle(),
          isBlocked: false,
          onClick: AccountDeletionMessage.ClickedDeleteAccount(),
          icon: Trash2,
        }),
        ConfirmationDialog.view(h, model.confirmation, {
          key: "account-deletion",
          title: "退会の確認",
          description: "本当にアカウントを削除しますか? この操作は取り消せません。",
          confirm: {
            label: "退会を確定する",
            onClick: AccountDeletionMessage.ClickedConfirmDeletion(),
            isBlocked: false,
          },
        }),
      ]),
    ]),
});

export const AccountDeletion = AccountDeletionNoDeps.pipe(Component.provide(DeleteAccount.layer));
