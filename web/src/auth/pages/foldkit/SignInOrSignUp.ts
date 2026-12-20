import { Effect, Option, Schema } from "effect";
import { Command, Submodel, type Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { defineTaggedUnion } from "foldkit/schema";
import { modifyFields } from "foldkit/struct";
import { Github, KeyRound, Mail } from "lucide";

import { acceptInvitationPath } from "@core/invitation/accept-path";
import { TAIMEI_SERVICES } from "@core/services";
import { SignInPurpose } from "@core/sign-in-params";

import {
  PASSKEY_SIGN_IN_FAILURE_TEXTS,
  PasskeySignIn,
  signInWithPasskey,
} from "../../../passkey/foldkit/passkey-sign-in";
import { isPasskeySupported } from "../../../passkey/webauthn";
import { SpaHttpClient } from "../../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../../shared/foldkit/submission";
import { buttonView } from "../../../shared/foldkit/ui/button-view";
import { maybeAlertTextView } from "../../../shared/foldkit/ui/alert-text-view";
import { textLinkClassName } from "../../../shared/ui/class-names";
import { inputView } from "../../../shared/foldkit/ui/input-view";
import { formView } from "../../../shared/foldkit/ui/form-view";
import {
  maybeFirstInvalidField,
  maybeFieldError,
  type RequiredField,
} from "../../../shared/required-field";
import { focusField } from "../../../shared/foldkit/focus-field";
import { authPageCardView } from "../../foldkit/auth-page-card-view";
import {
  canaryIconHref,
  canaryIconId,
  canaryTokensView,
  maybeCanaryTokenId,
} from "../../foldkit/canary-tokens";
import { signInClient } from "../../sign-in-client";

export const SignKind = Schema.Literals(["SignIn", "SignUp", "Reauthenticate"]);
export type SignKind = typeof SignKind.Type;

const Route = Schema.Literals(["MagicLink", "GitHub", "Passkey"]);
type Route = typeof Route.Type;

const Attempt = defineTaggedUnion({
  Idle: {},
  Submitting: { route: Route },
  Rejected: { message: Schema.String },
  MagicLinkSent: {},
});
type Attempt = typeof Attempt.Type;

const PasskeyEntry = defineTaggedUnion({
  Hidden: {},
  Shown: {},
});

export const Model = Schema.Struct({
  kind: SignKind,
  purpose: SignInPurpose,
  origin: Schema.String,
  otherPageHref: Schema.String,
  visit: Schema.Int,
  email: Schema.String,
  name: Schema.String,
  attempt: Attempt,
  passkey: PasskeyEntry,
  showsRequiredErrors: Schema.Boolean,
});
export type Model = typeof Model.Type;

export const Message = defineMessageUnion({
  UpdatedEmail: { value: Schema.String },
  UpdatedName: { value: Schema.String },
  SubmittedMagicLinkForm: {},
  ClickedGitHubSignIn: {},
  SucceededSendMagicLink: { visit: Schema.Int },
  FailedSendMagicLink: { visit: Schema.Int, message: Schema.String },
  SucceededStartGitHubSignIn: {},
  FailedStartGitHubSignIn: { visit: Schema.Int, message: Schema.String },
  CompletedAddCanaryIcon: {},
  CompletedRemoveCanaryIcon: {},
  CompletedFocusField: {},
  CompletedLoadPasskeyEntry: { visit: Schema.Int, isShown: Schema.Boolean },
  ClickedPasskeySignIn: {},
  CompletedSignInWithPasskey: { visit: Schema.Int, result: PasskeySignIn },
});
export type Message = typeof Message.Type;

export const OutMessage = defineMessageUnion({
  SignedInWithPasskey: { redirectUrl: Schema.String },
});
export type OutMessage = typeof OutMessage.Type;

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

type SignTexts = Readonly<{
  title: (serviceName: string) => string;
  description: string;
  submitLabel: string;
  gitHubLabel: string;
  gitHubFailedMessage: string;
  sentTail: string;
  otherPagePrompt: string;
  otherPageLabel: string;
}>;

const SIGN_IN_TEXTS: SignTexts = {
  title: (serviceName) => `${serviceName} にログイン`,
  description: "Magic Link または GitHub アカウントでログイン",
  submitLabel: "Magic Link を送信",
  gitHubLabel: "GitHub でログイン",
  gitHubFailedMessage: "GitHub ログインに失敗しました",
  sentTail:
    " に Magic Link を送信しました。メール内のリンクをクリックしてログインを完了してください。",
  otherPagePrompt: "アカウントをお持ちでない方は ",
  otherPageLabel: "新規登録",
};

const TEXTS: Readonly<Record<SignKind, SignTexts>> = {
  SignIn: SIGN_IN_TEXTS,
  SignUp: {
    title: (serviceName) => `${serviceName} に登録`,
    description: "Magic Link または GitHub で新規登録",
    submitLabel: "Magic Link で登録",
    gitHubLabel: "GitHub で登録",
    gitHubFailedMessage: "GitHub サインアップに失敗しました",
    sentTail:
      " に Magic Link を送信しました。メール内のリンクをクリックして登録を完了してください。",
    otherPagePrompt: "すでにアカウントをお持ちの方は ",
    otherPageLabel: "ログイン",
  },
  Reauthenticate: {
    ...SIGN_IN_TEXTS,
    title: (serviceName) => `${serviceName} にもう一度ログイン`,
    description: "本人確認のため、もう一度ログインしてください",
    otherPagePrompt: "",
    otherPageLabel: "元の画面へ戻る",
  },
};

const MAGIC_LINK_FAILED_MESSAGE = "Magic Link の送信に失敗しました";

const callbackUrlOf = ({ kind, origin, purpose }: Model): string => {
  switch (purpose.type) {
    case "AcceptingInvitation":
      return `${origin}${acceptInvitationPath({ invitation_token: purpose.invitation_token, target: purpose.target })}`;
    case "Ordinary":
      return kind === "SignUp"
        ? (purpose.sign_up_url ?? purpose.target.redirect_url)
        : purpose.target.redirect_url;
  }
};

const attemptSubmission = (attempt: Attempt, route: Route): Submission =>
  Attempt.matchOrElse(
    attempt,
    { Submitting: ({ route: running }) => submissionWhile(running === route) },
    () => Submission.Idle(),
  );

const isBlockedFor = (attempt: Attempt, route: Route): boolean =>
  Attempt.matchOrElse(
    attempt,
    { Submitting: ({ route: running }) => running !== route },
    () => false,
  );

const maybeAttemptRejection = (attempt: Attempt): Option.Option<string> =>
  Attempt.matchOrElse(attempt, { Rejected: ({ message }) => Option.some(message) }, () =>
    Option.none(),
  );

const NAME_FIELD = { id: "name", label: "お名前" } as const;
const EMAIL_FIELD = { id: "email", label: "メールアドレス" } as const;

const requiredFieldsOf = (model: Model): ReadonlyArray<RequiredField> => [
  ...(model.kind === "SignUp" ? [{ ...NAME_FIELD, value: model.name }] : []),
  { ...EMAIL_FIELD, value: model.email, isEmail: true },
];

export const FocusMagicLinkField = Command.define("FocusMagicLinkField", {
  args: { id: Schema.String },
  messages: [Message.CompletedFocusField],
  execute: ({ id }) => focusField(id).pipe(Effect.as(Message.CompletedFocusField())),
});

const AddCanaryIcon = Command.define("AddCanaryIcon", {
  args: { tokenId: Schema.String },
  messages: [Message.CompletedAddCanaryIcon],
  execute: ({ tokenId }) =>
    Effect.sync(() => {
      if (document.getElementById(canaryIconId) === null) {
        const link = document.createElement("link");
        link.id = canaryIconId;
        link.rel = "icon";
        link.href = canaryIconHref(tokenId);
        link.type = "image/x-icon";
        document.head.appendChild(link);
      }
    }).pipe(Effect.as(Message.CompletedAddCanaryIcon())),
});

export const RemoveCanaryIcon = Command.define("RemoveCanaryIcon", {
  messages: [Message.CompletedRemoveCanaryIcon],
  execute: Effect.sync(() => document.getElementById(canaryIconId)?.remove()).pipe(
    Effect.as(Message.CompletedRemoveCanaryIcon()),
  ),
});

export const SendMagicLink = Command.define("SendMagicLink", {
  args: {
    visit: Schema.Int,
    email: Schema.String,
    maybeName: Schema.Option(Schema.String),
    callbackUrl: Schema.String,
  },
  messages: [Message.SucceededSendMagicLink, Message.FailedSendMagicLink],
  execute: ({ visit, email, maybeName, callbackUrl }) =>
    Effect.tryPromise(() =>
      signInClient.signIn.magicLink({
        email,
        callbackURL: callbackUrl,
        ...Option.match(maybeName, { onNone: () => ({}), onSome: (name) => ({ name }) }),
      }),
    ).pipe(
      Effect.map(({ error }) =>
        error === null
          ? Message.SucceededSendMagicLink({ visit })
          : Message.FailedSendMagicLink({
              visit,
              message: error.message ?? MAGIC_LINK_FAILED_MESSAGE,
            }),
      ),
      Effect.catchTag("UnknownError", () =>
        Effect.succeed(Message.FailedSendMagicLink({ visit, message: MAGIC_LINK_FAILED_MESSAGE })),
      ),
    ),
});

export const StartGitHubSignIn = Command.define("StartGitHubSignIn", {
  args: { visit: Schema.Int, callbackUrl: Schema.String, failedMessage: Schema.String },
  messages: [Message.SucceededStartGitHubSignIn, Message.FailedStartGitHubSignIn],
  execute: ({ visit, callbackUrl, failedMessage }) =>
    Effect.tryPromise(() =>
      signInClient.signIn.social({ provider: "github", callbackURL: callbackUrl }),
    ).pipe(
      Effect.map(({ error }) =>
        error === null
          ? Message.SucceededStartGitHubSignIn()
          : Message.FailedStartGitHubSignIn({ visit, message: error.message ?? failedMessage }),
      ),
      Effect.catchTag("UnknownError", () =>
        Effect.succeed(Message.FailedStartGitHubSignIn({ visit, message: failedMessage })),
      ),
    ),
});

export const LoadPasskeyEntry = Command.define("LoadPasskeyEntry", {
  args: { visit: Schema.Int },
  messages: [Message.CompletedLoadPasskeyEntry],
  execute: ({ visit }) =>
    Effect.gen(function* () {
      const isShown = yield* isPasskeySupported;
      return Message.CompletedLoadPasskeyEntry({ visit, isShown });
    }),
});

export const SignInWithPasskey = Command.define("SignInWithPasskey", {
  args: { visit: Schema.Int, redirectUrl: Schema.String },
  messages: [Message.CompletedSignInWithPasskey],
  execute: ({ visit, redirectUrl }) =>
    Effect.gen(function* () {
      const result = yield* signInWithPasskey(yield* SpaHttpClient, redirectUrl);
      return Message.CompletedSignInWithPasskey({ visit, result });
    }),
});

const OFFERS_PASSKEY: Readonly<Record<SignKind, boolean>> = {
  SignIn: true,
  SignUp: false,
  Reauthenticate: true,
};

const offersPasskey = (kind: SignKind, purpose: SignInPurpose): boolean =>
  OFFERS_PASSKEY[kind] && purpose.type === "Ordinary";

export const init = (
  start: Readonly<{
    kind: SignKind;
    purpose: SignInPurpose;
    origin: string;
    otherPageHref: string;
    visit: number;
  }>,
): Update.Return<Model, Message, SpaHttpClient> => ({
  model: {
    ...start,
    email: "",
    name: "",
    attempt: Attempt.Idle(),
    passkey: PasskeyEntry.Hidden(),
    showsRequiredErrors: false,
  },
  commands: [
    ...Option.match(maybeCanaryTokenId, {
      onNone: () => [],
      onSome: (tokenId) => [AddCanaryIcon({ tokenId })],
    }),
    ...(offersPasskey(start.kind, start.purpose) ? [LoadPasskeyEntry({ visit: start.visit })] : []),
  ],
});

const whenStartable = <R>(
  model: Model,
  next: () => Update.Return<Model, Message, R>,
): Update.Return<Model, Message, R> =>
  Attempt.matchOrElse(model.attempt, { Idle: next, Rejected: next }, () => ({ model }));

const begin = <R>(
  model: Model,
  route: Route,
  command: Update.Commands<Message, R>[number],
): Update.Return<Model, Message, R> => ({
  model: modifyFields(model, { attempt: () => Attempt.Submitting({ route }) }),
  commands: [command],
});

const submitMagicLink = (model: Model): Update.Return<Model, Message> =>
  whenStartable(model, () =>
    Option.match(maybeFirstInvalidField(requiredFieldsOf(model)), {
      onSome: (field) => ({
        model: modifyFields(model, { showsRequiredErrors: () => true }),
        commands: [FocusMagicLinkField({ id: field.id })],
      }),
      onNone: () =>
        begin(
          model,
          "MagicLink",
          SendMagicLink({
            visit: model.visit,
            email: model.email,
            maybeName: model.kind === "SignUp" ? Option.some(model.name) : Option.none(),
            callbackUrl: callbackUrlOf(model),
          }),
        ),
    }),
  );

const startGitHubSignIn = (model: Model): Update.Return<Model, Message> =>
  whenStartable(model, () =>
    begin(
      model,
      "GitHub",
      StartGitHubSignIn({
        visit: model.visit,
        callbackUrl: callbackUrlOf(model),
        failedMessage: TEXTS[model.kind].gitHubFailedMessage,
      }),
    ),
  );

const startPasskeySignIn = (model: Model): UpdateReturn =>
  PasskeyEntry.guards.Hidden(model.passkey)
    ? { model }
    : whenStartable(model, () =>
        begin(
          model,
          "Passkey",
          SignInWithPasskey({ visit: model.visit, redirectUrl: model.purpose.target.redirect_url }),
        ),
      );

const forThisVisit = (model: Model, visit: number, next: () => UpdateReturn): UpdateReturn =>
  visit === model.visit ? next() : { model };

const settle = (model: Model, visit: number, route: Route, next: Attempt): UpdateReturn =>
  forThisVisit(model, visit, () =>
    Attempt.matchOrElse<UpdateReturn>(
      model.attempt,
      {
        Submitting: ({ route: running }) =>
          running === route ? { model: modifyFields(model, { attempt: () => next }) } : { model },
      },
      () => ({ model }),
    ),
  );

const finishPasskeySignIn = (model: Model, visit: number, result: PasskeySignIn): UpdateReturn =>
  PasskeySignIn.match<UpdateReturn>(result, {
    SignedIn: ({ redirectUrl }) => ({
      model,
      outMessage: OutMessage.SignedInWithPasskey({ redirectUrl }),
    }),
    Cancelled: () => settle(model, visit, "Passkey", Attempt.Idle()),
    Failed: ({ failure }) =>
      settle(
        model,
        visit,
        "Passkey",
        Attempt.Rejected({ message: PASSKEY_SIGN_IN_FAILURE_TEXTS[failure] }),
      ),
  });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    UpdatedEmail: ({ value }) => ({ model: modifyFields(model, { email: () => value }) }),
    UpdatedName: ({ value }) => ({ model: modifyFields(model, { name: () => value }) }),
    SubmittedMagicLinkForm: () => submitMagicLink(model),
    CompletedFocusField: () => ({ model }),
    ClickedGitHubSignIn: () => startGitHubSignIn(model),
    SucceededSendMagicLink: ({ visit }) =>
      settle(model, visit, "MagicLink", Attempt.MagicLinkSent()),
    FailedSendMagicLink: ({ visit, message: failure }) =>
      settle(model, visit, "MagicLink", Attempt.Rejected({ message: failure })),
    SucceededStartGitHubSignIn: () => ({ model }),
    FailedStartGitHubSignIn: ({ visit, message: failure }) =>
      settle(model, visit, "GitHub", Attempt.Rejected({ message: failure })),
    CompletedAddCanaryIcon: () => ({ model }),
    CompletedRemoveCanaryIcon: () => ({ model }),
    CompletedLoadPasskeyEntry: ({ visit, isShown }) =>
      forThisVisit(model, visit, () => ({
        model: modifyFields(model, {
          passkey: () => (isShown ? PasskeyEntry.Shown() : PasskeyEntry.Hidden()),
        }),
      })),
    ClickedPasskeySignIn: () => startPasskeySignIn(model),
    CompletedSignInWithPasskey: ({ visit, result }) => finishPasskeySignIn(model, visit, result),
  });

const sentView = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class("text-sm text-muted-foreground")],
    [h.strong([h.Class("font-medium text-foreground")], [model.email]), TEXTS[model.kind].sentTail],
  );

const magicLinkFormView = (model: Model, h: HtmlBuilder<Message>): Html =>
  formView(
    {
      onSubmit: Message.SubmittedMagicLinkForm(),
      attributes: [h.Class("space-y-3")],
      children: [
        ...(model.kind === "SignUp"
          ? [
              inputView(
                {
                  ...NAME_FIELD,
                  type: "text",
                  value: model.name,
                  enterKeyHint: "next",
                  maybeErrorMessage: maybeFieldError(model.showsRequiredErrors, {
                    ...NAME_FIELD,
                    value: model.name,
                  }),
                  onInput: (value) => Message.UpdatedName({ value }),
                  submission: submissionWhile(Attempt.guards.Submitting(model.attempt)),
                  placeholder: "山田 太郎",
                  autocomplete: "name",
                },
                h,
              ),
            ]
          : []),
        inputView(
          {
            ...EMAIL_FIELD,
            type: "email",
            value: model.email,
            enterKeyHint: "send",
            maybeErrorMessage: maybeFieldError(model.showsRequiredErrors, {
              ...EMAIL_FIELD,
              value: model.email,
              isEmail: true,
            }),
            onInput: (value) => Message.UpdatedEmail({ value }),
            submission: submissionWhile(Attempt.guards.Submitting(model.attempt)),
            placeholder: "you@example.com",
            autocomplete: "username",
          },
          h,
        ),
        buttonView(
          {
            label: TEXTS[model.kind].submitLabel,
            type: "submit",
            look: "primary",
            submission: attemptSubmission(model.attempt, "MagicLink"),
            isBlocked: isBlockedFor(model.attempt, "MagicLink"),
            icon: Mail,
          },
          h,
        ),
      ],
    },
    h,
  );

const passkeySignInView = (model: Model, h: HtmlBuilder<Message>): ReadonlyArray<Html> =>
  PasskeyEntry.matchOrElse(
    model.passkey,
    {
      Shown: () => [
        buttonView(
          {
            label: "パスキーでログイン",
            type: "button",
            look: "outline",
            submission: attemptSubmission(model.attempt, "Passkey"),
            isBlocked: isBlockedFor(model.attempt, "Passkey"),
            onClick: Message.ClickedPasskeySignIn(),
            icon: KeyRound,
          },
          h,
        ),
      ],
    },
    () => [],
  );

const socialSignInView = (model: Model, h: HtmlBuilder<Message>): ReadonlyArray<Html> =>
  model.purpose.type === "Ordinary"
    ? [
        h.div(
          [h.Class("relative")],
          [
            h.div(
              [h.Class("absolute inset-0 flex items-center")],
              [h.span([h.Class("w-full border-t")])],
            ),
            h.div(
              [h.Class("relative flex justify-center text-xs uppercase")],
              [h.span([h.Class("bg-card px-2 text-muted-foreground")], ["または"])],
            ),
          ],
        ),
        buttonView(
          {
            label: TEXTS[model.kind].gitHubLabel,
            type: "button",
            look: "outline",
            submission: attemptSubmission(model.attempt, "GitHub"),
            isBlocked: isBlockedFor(model.attempt, "GitHub"),
            onClick: Message.ClickedGitHubSignIn(),
            icon: Github,
          },
          h,
        ),
        ...passkeySignInView(model, h),
      ]
    : [
        h.p(
          [h.Class("text-center text-xs text-muted-foreground")],
          ["招待を受諾するには、招待されたメールアドレスで Magic Link をご利用ください。"],
        ),
      ];

const otherPageLinkView = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class("text-center text-sm text-muted-foreground")],
    [
      TEXTS[model.kind].otherPagePrompt,
      h.a(
        [h.Href(model.otherPageHref), h.Class(textLinkClassName)],
        [TEXTS[model.kind].otherPageLabel],
      ),
    ],
  );

const editingView = (model: Model, h: HtmlBuilder<Message>): ReadonlyArray<Html> => [
  magicLinkFormView(model, h),
  ...socialSignInView(model, h),
  otherPageLinkView(model, h),
];

export const view = Submodel.defineView<Model, Message>((model, h) =>
  authPageCardView(
    {
      title: TEXTS[model.kind].title(TAIMEI_SERVICES[model.purpose.target.service_name].name),
      description: TEXTS[model.kind].description,
      width: "sm",
      hidden: canaryTokensView(h),
      content: [
        ...Attempt.matchOrElse(model.attempt, { MagicLinkSent: () => [sentView(model, h)] }, () =>
          editingView(model, h),
        ),
        ...maybeAlertTextView(maybeAttemptRejection(model.attempt), h),
      ],
    },
    h,
  ),
);
