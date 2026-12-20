import { Effect, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { checkSession } from "../../auth/sign-in-client";
import { type FailureMessages, transportOutcomeTexts } from "../../shared/failure-message";
import { ACCOUNT_HOME_PATH } from "../../shared/landing-paths";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { type DeclaredFailure, SpaHttpClient } from "../../shared/spa-http-client";
import { cardClassNames } from "../../shared/ui/class-names";
import { externalLinkView } from "../../shared/ui/external-link-view";
import { fullScreenStatusView } from "../../shared/ui/icon-view";

const AcceptFailure = contractFailure([
  "EmailMismatch",
  "ExpiredOrUsed",
  "NotFound",
  "Unauthorized",
]);

const Phase = UiSchema.TaggedEnum({
  Accepting: {},
  Leaving: {},
  Failed: { message: Schema.String },
});

export const AcceptInvitationPageMessage = UiSchema.TaggedEnum({
  SucceededAcceptInvitation: {},
  FailedAcceptInvitation: { failure: AcceptFailure },
});

export const AcceptInvitationPageEvents = UiSchema.TaggedEnum({
  AcceptedInvitation: { redirectUrl: Schema.String },
  RequiredSignIn: {},
});

const ACCEPT_FAILED = "招待の受諾に失敗しました。";

const TOKEN_MISSING = "招待トークンが見つかりません。";

const DECLARED_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"invitation", "accept">> = {
  EmailMismatch:
    "この招待は別のメールアドレス宛です。招待されたアドレスでログインし直してください。",
  ExpiredOrUsed: "この招待は期限切れか、既に使用されています。",
  NotFound: "招待が見つかりません。",
};

const FAILURE_MESSAGES = { ...DECLARED_FAILURE_MESSAGES, ...transportOutcomeTexts(ACCEPT_FAILED) };

export class AcceptInvitation extends Command.Service<AcceptInvitation>()(
  "invitation/AcceptInvitation",
  {
    args: { invitationToken: Schema.String },
    success: AcceptInvitationPageMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ invitationToken }) =>
        Effect.gen(function* () {
          const isSignedIn = yield* checkSession;
          if (!isSignedIn) {
            return AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unauthorized" });
          }
          yield* client.invitation.accept({ payload: { invitation_token: invitationToken } });
          return AcceptInvitationPageMessage.SucceededAcceptInvitation();
        }).pipe(
          messageOnFailure({
            failure: AcceptFailure,
            asUnexpected: ["UnknownError"],
            toMessage: (failure) => AcceptInvitationPageMessage.FailedAcceptInvitation({ failure }),
          }),
        );
    }),
  );
}

const whileAccepting = <Next>(
  model: { readonly phase: typeof Phase.Type },
  next: () => Next,
): Next | typeof model => (Phase.guards.Accepting(model.phase) ? next() : model);

const failedView = <M>(h: Html.H<M>, message: string): View.Element<M> =>
  View.build(
    h.main.class(
      "relative flex min-h-svh flex-col items-center justify-center gap-6 bg-background p-6 md:p-10",
    ),
    [
      h.div
        .class(`${cardClassNames.root} w-full max-w-sm`)
        .children(
          h.div
            .class(cardClassNames.header)
            .children(
              h.h1.class(cardClassNames.title).children("招待を受諾できませんでした"),
              h.div.class(cardClassNames.description).children(message),
            ),
          h.div
            .class(cardClassNames.content)
            .children(
              h.span
                .class("text-sm")
                .children(
                  externalLinkView(h, { label: "アカウントに戻る", href: ACCOUNT_HOME_PATH }),
                ),
            ),
        ),
    ],
  );

export const AcceptInvitationPageNoDeps = Html.component({
  name: "AcceptInvitationPage",
  props: Schema.Struct({
    invitationToken: Schema.UndefinedOr(Schema.String),
    redirectUrl: Schema.String,
  }),
  model: Schema.Struct({ phase: Phase }),
  message: AcceptInvitationPageMessage,
  events: AcceptInvitationPageEvents,
}).make({
  init: ($) => {
    const { invitationToken } = $.props;
    return invitationToken === undefined || invitationToken === ""
      ? $.set({ phase: Phase.Failed({ message: TOKEN_MISSING }) })
      : $.set({ phase: Phase.Accepting() }).run(AcceptInvitation.make({ invitationToken }));
  },
  update: {
    SucceededAcceptInvitation: ($) =>
      whileAccepting($.model, () =>
        $.evolve({ phase: Phase.Leaving() }).emit(
          AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: $.props.redirectUrl }),
        ),
      ),
    FailedAcceptInvitation: ($, { failure }) =>
      whileAccepting($.model, () =>
        failure === "Unauthorized"
          ? $.evolve({ phase: Phase.Leaving() }).emit(AcceptInvitationPageEvents.RequiredSignIn())
          : $.evolve({ phase: Phase.Failed({ message: FAILURE_MESSAGES[failure] }) }),
      ),
  },
  view: (h, model) =>
    Phase.match(model.phase, {
      Accepting: () => fullScreenStatusView(h, "読み込み中…"),
      Leaving: () => fullScreenStatusView(h, "読み込み中…"),
      Failed: ({ message }) => failedView(h, message),
    }),
});

export const AcceptInvitationPage = AcceptInvitationPageNoDeps.pipe(
  Component.provide(AcceptInvitation.layer),
);
