import { Effect, Layer, Option, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Github, KeyRound, Mail } from "lucide";

import { acceptInvitationPath } from "@core/invitation/accept-path";
import { TAIMEI_SERVICES } from "@core/services";
import { SignInPurpose } from "@core/sign-in-params";

import {
  PASSKEY_SIGN_IN_FAILURE_TEXTS,
  PasskeySignIn,
  signInWithPasskey,
} from "../../passkey/passkey-sign-in";
import { isPasskeySupported } from "../../passkey/webauthn";
import { AuthClient, type SignInStarted } from "../../shared/auth-client";
import { transportOutcomeTexts } from "../../shared/failure-message";
import { focusField } from "../../shared/focus-field";
import {
  isEmailShaped,
  maybeFieldError,
  maybeFirstInvalidField,
  type RequiredField,
} from "../../shared/required-field";
import { restoredPages } from "../../shared/restored-page";
import { RouteHref } from "../../shared/route-href";
import { messageOnFailure, UndistinguishedFailure } from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../shared/submission";
import { maybeAlertTextView } from "../../shared/ui/alert-text-view";
import { buttonView } from "../../shared/ui/button-view";
import { externalLinkView } from "../../shared/ui/external-link-view";
import { formView } from "../../shared/ui/form-view";
import { inputView } from "../../shared/ui/input-view";
import { routeLinkView } from "../../shared/ui/route-link-view";
import { authPageCardView } from "../auth-page-card-view";
import { canaryHeadOf, canaryTokensView, maybeCanaryTokenIdOf } from "../canary-tokens";

const SignKind = Schema.Literals(["SignIn", "SignUp", "Reauthenticate"]);
export type SignKind = typeof SignKind.Type;

export const OtherPageLink = UiSchema.TaggedEnum({
  InApp: { href: RouteHref },
  External: { href: Schema.String },
});
export type OtherPageLink = typeof OtherPageLink.Type;

const Route = Schema.Literals(["MagicLink", "GitHub", "Passkey"]);
type Route = typeof Route.Type;

const RequestRoute = Schema.Literals(["MagicLink", "GitHub"]);
type RequestRoute = typeof RequestRoute.Type;

const Attempt = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: { route: Route },
  LeavingForGitHub: {},
  Rejected: { message: Schema.String },
  MagicLinkSent: {},
});
type Attempt = typeof Attempt.Type;

const ATTEMPT_AFTER_SUCCESS: Readonly<Record<RequestRoute, Attempt>> = {
  MagicLink: Attempt.MagicLinkSent(),
  GitHub: Attempt.LeavingForGitHub(),
};

const SignInRequest = UiSchema.TaggedEnum({
  Accepted: {},
  Refused: { message: Schema.String },
  Failed: { failure: UndistinguishedFailure },
});

const PasskeyEntry = UiSchema.TaggedEnum({
  Hidden: {},
  Shown: {},
});

const Model = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  attempt: Attempt,
  passkey: PasskeyEntry,
  showsRequiredErrors: Schema.Boolean,
});
type Model = typeof Model.Type;

const SignInOrSignUpPageMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  UpdatedName: { value: Schema.String },
  SubmittedMagicLinkForm: {},
  ClickedGitHubSignIn: {},
  ClickedPasskeySignIn: {},
  SettledSignInRequest: { route: RequestRoute, result: SignInRequest },
  CompletedLoadPasskeyEntry: { isShown: Schema.Boolean },
  CompletedSignInWithPasskey: { result: PasskeySignIn },
  RestoredPage: {},
});

export const SignInOrSignUpPageEvents = UiSchema.TaggedEnum({
  SignedInWithPasskey: { redirectUrl: Schema.String },
});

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

const PageProps = Schema.Struct({
  kind: SignKind,
  purpose: SignInPurpose,
  origin: Schema.String,
  canaryTokenId: Schema.UndefinedOr(Schema.String),
  otherPageLink: OtherPageLink,
});
type PageProps = typeof PageProps.Type;

const callbackUrlOf = ({ kind, origin, purpose }: PageProps): string => {
  switch (purpose.type) {
    case "AcceptingInvitation":
      return `${origin}${acceptInvitationPath({ invitation_token: purpose.invitation_token, target: purpose.target })}`;
    case "Ordinary":
      return kind === "SignUp"
        ? (purpose.sign_up_url ?? purpose.target.redirect_url)
        : purpose.target.redirect_url;
  }
};

const maybeRunningRoute = (attempt: Attempt): Option.Option<Route> =>
  Attempt.matchOrElse(
    attempt,
    {
      Submitting: ({ route }) => Option.some(route),
      LeavingForGitHub: () => Option.some<Route>("GitHub"),
    },
    () => Option.none(),
  );

const attemptSubmission = (attempt: Attempt, route: Route): Submission =>
  submissionWhile(Option.contains(maybeRunningRoute(attempt), route));

const isBlockedFor = (attempt: Attempt, route: Route): boolean =>
  Option.exists(maybeRunningRoute(attempt), (running) => running !== route);

const maybeAttemptRejection = (attempt: Attempt): Option.Option<string> =>
  Attempt.matchOrElse(attempt, { Rejected: ({ message }) => Option.some(message) }, () =>
    Option.none(),
  );

const NAME_FIELD = { id: "name", label: "お名前" } as const;
const EMAIL_FIELD = { id: "email", label: "メールアドレス" } as const;

const requiredFieldsOf = (kind: SignKind, model: Model): ReadonlyArray<RequiredField> => [
  ...(kind === "SignUp" ? [{ ...NAME_FIELD, value: model.name }] : []),
  { ...EMAIL_FIELD, value: model.email, isWellFormed: isEmailShaped },
];

const settledSignInRequest = (route: RequestRoute, started: SignInStarted) =>
  started.pipe(
    Effect.as(SignInRequest.Accepted()),
    Effect.catchTag("SignInRefused", ({ message }) =>
      Effect.succeed(SignInRequest.Refused({ message })),
    ),
    messageOnFailure({
      failure: UndistinguishedFailure,
      toMessage: (failure) => SignInRequest.Failed({ failure }),
    }),
    Effect.map((result) => SignInOrSignUpPageMessage.SettledSignInRequest({ route, result })),
  );

const requestFailedTexts = (kind: SignKind, route: RequestRoute) =>
  transportOutcomeTexts(
    route === "GitHub" ? TEXTS[kind].gitHubFailedMessage : MAGIC_LINK_FAILED_MESSAGE,
  );

class SendMagicLink extends Command.Service<SendMagicLink>()("auth/SendMagicLink", {
  args: {
    email: Schema.String,
    maybeName: Schema.Option(Schema.String),
    callbackUrl: Schema.String,
  },
  success: SignInOrSignUpPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) =>
        ({ email, maybeName, callbackUrl }) =>
          settledSignInRequest(
            "MagicLink",
            auth.sendMagicLink({
              email,
              callbackURL: callbackUrl,
              ...Option.match(maybeName, { onNone: () => ({}), onSome: (name) => ({ name }) }),
            }),
          ),
    ),
  );
}

class StartGitHubSignIn extends Command.Service<StartGitHubSignIn>()("auth/StartGitHubSignIn", {
  args: { callbackUrl: Schema.String },
  success: SignInOrSignUpPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) =>
        ({ callbackUrl }) =>
          settledSignInRequest("GitHub", auth.startGitHubSignIn(callbackUrl)),
    ),
  );
}

class LoadPasskeyEntry extends Command.Service<LoadPasskeyEntry>()("auth/LoadPasskeyEntry", {
  success: SignInOrSignUpPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.map(isPasskeySupported, (isShown) =>
      SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown }),
    ),
  );
}

class SignInWithPasskey extends Command.Service<SignInWithPasskey>()("auth/SignInWithPasskey", {
  args: { redirectUrl: Schema.String },
  success: SignInOrSignUpPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ redirectUrl }) =>
        Effect.map(signInWithPasskey(client, redirectUrl), (result) =>
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({ result }),
        );
    }),
  );
}

const OFFERS_PASSKEY: Readonly<Record<SignKind, boolean>> = {
  SignIn: true,
  SignUp: false,
  Reauthenticate: true,
};

const offersPasskey = (kind: SignKind, purpose: SignInPurpose): boolean =>
  OFFERS_PASSKEY[kind] && purpose.type === "Ordinary";

const whenStartable = <Next>(model: Model, next: () => Next): Next | Model =>
  Attempt.guards.Idle(model.attempt) || Attempt.guards.Rejected(model.attempt) ? next() : model;

const whileSubmitting = <Next>(model: Model, route: Route, next: () => Next): Next | Model =>
  Attempt.guards.Submitting(model.attempt) && model.attempt.route === route ? next() : model;

const sentView = <M>(h: Html.H<M>, props: PageProps, model: Model): View.Element<M> =>
  View.build(h.p.class("text-sm text-muted-foreground"), [
    h.strong.class("font-medium text-foreground").children(model.email),
    TEXTS[props.kind].sentTail,
  ]);

const magicLinkFormView = (
  h: Html.H<typeof SignInOrSignUpPageMessage.Type>,
  props: PageProps,
  model: Model,
): View.Element<typeof SignInOrSignUpPageMessage.Type> =>
  formView(h, {
    onSubmit: SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
    layout: "space-y-3",
    children: [
      props.kind === "SignUp" &&
        inputView(h, {
          ...NAME_FIELD,
          type: "text",
          value: model.name,
          enterKeyHint: "next",
          maybeErrorMessage: maybeFieldError(model.showsRequiredErrors, {
            ...NAME_FIELD,
            value: model.name,
          }),
          onInput: (value) => SignInOrSignUpPageMessage.UpdatedName({ value }),
          submission: submissionWhile(Option.isSome(maybeRunningRoute(model.attempt))),
          placeholder: "山田 太郎",
          autocomplete: "name",
        }),
      inputView(h, {
        ...EMAIL_FIELD,
        type: "email",
        value: model.email,
        enterKeyHint: "send",
        maybeErrorMessage: maybeFieldError(model.showsRequiredErrors, {
          ...EMAIL_FIELD,
          value: model.email,
          isWellFormed: isEmailShaped,
        }),
        onInput: (value) => SignInOrSignUpPageMessage.UpdatedEmail({ value }),
        submission: submissionWhile(Option.isSome(maybeRunningRoute(model.attempt))),
        placeholder: "you@example.com",
        autocomplete: "username",
      }),
      buttonView(h, {
        label: TEXTS[props.kind].submitLabel,
        type: "submit",
        look: "primary",
        submission: attemptSubmission(model.attempt, "MagicLink"),
        isBlocked: isBlockedFor(model.attempt, "MagicLink"),
        icon: Mail,
      }),
    ],
  });

const passkeySignInView = (
  h: Html.H<typeof SignInOrSignUpPageMessage.Type>,
  model: Model,
): View.Element<typeof SignInOrSignUpPageMessage.Type> | undefined =>
  PasskeyEntry.matchOrElse(
    model.passkey,
    {
      Shown: () =>
        buttonView(h, {
          label: "パスキーでログイン",
          type: "button",
          look: "outline",
          submission: attemptSubmission(model.attempt, "Passkey"),
          isBlocked: isBlockedFor(model.attempt, "Passkey"),
          onClick: SignInOrSignUpPageMessage.ClickedPasskeySignIn(),
          icon: KeyRound,
        }),
    },
    () => undefined,
  );

const socialSignInView = (
  h: Html.H<typeof SignInOrSignUpPageMessage.Type>,
  props: PageProps,
  model: Model,
): View.Children<typeof SignInOrSignUpPageMessage.Type, never> =>
  props.purpose.type === "Ordinary"
    ? [
        h.div
          .class("relative")
          .children(
            h.div
              .class("absolute inset-0 flex items-center")
              .children(h.span.class("w-full border-t")),
            h.div
              .class("relative flex justify-center text-xs uppercase")
              .children(h.span.class("bg-card px-2 text-muted-foreground").children("または")),
          ),
        buttonView(h, {
          label: TEXTS[props.kind].gitHubLabel,
          type: "button",
          look: "outline",
          submission: attemptSubmission(model.attempt, "GitHub"),
          isBlocked: isBlockedFor(model.attempt, "GitHub"),
          onClick: SignInOrSignUpPageMessage.ClickedGitHubSignIn(),
          icon: Github,
        }),
        passkeySignInView(h, model),
      ]
    : [
        h.p
          .class("text-center text-xs text-muted-foreground")
          .children("招待を受諾するには、招待されたメールアドレスで Magic Link をご利用ください。"),
      ];

const otherPageLinkView = <M>(h: Html.H<M>, props: PageProps): View.Element<M> => {
  const label = TEXTS[props.kind].otherPageLabel;
  return View.build(h.p.class("text-center text-sm text-muted-foreground"), [
    TEXTS[props.kind].otherPagePrompt,
    OtherPageLink.match(props.otherPageLink, {
      InApp: ({ href }) => routeLinkView(h, { label, href, look: "text" }),
      External: ({ href }) => externalLinkView(h, { label, href }),
    }),
  ]);
};

const SignInOrSignUpPageNoDeps = Html.component({
  name: "SignInOrSignUpPage",
  props: PageProps,
  model: Model,
  message: SignInOrSignUpPageMessage,
  events: SignInOrSignUpPageEvents,
}).make({
  init: ($) => {
    const opened = $.set({
      email: "",
      name: "",
      attempt: Attempt.Idle(),
      passkey: PasskeyEntry.Hidden(),
      showsRequiredErrors: false,
    });
    return offersPasskey($.props.kind, $.props.purpose)
      ? opened.run(LoadPasskeyEntry.make())
      : opened;
  },
  update: {
    UpdatedEmail: ($, { value }) => $.evolve({ email: value }),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedMagicLinkForm: ($) =>
      whenStartable($.model, () =>
        Option.match(maybeFirstInvalidField(requiredFieldsOf($.props.kind, $.model)), {
          onSome: (field) => $.evolve({ showsRequiredErrors: true }).run(focusField(field.id)),
          onNone: () =>
            $.evolve({ attempt: Attempt.Submitting({ route: "MagicLink" }) }).run(
              SendMagicLink.make({
                email: $.model.email,
                maybeName: $.props.kind === "SignUp" ? Option.some($.model.name) : Option.none(),
                callbackUrl: callbackUrlOf($.props),
              }),
            ),
        }),
      ),
    ClickedGitHubSignIn: ($) =>
      whenStartable($.model, () =>
        $.evolve({ attempt: Attempt.Submitting({ route: "GitHub" }) }).run(
          StartGitHubSignIn.make({ callbackUrl: callbackUrlOf($.props) }),
        ),
      ),
    ClickedPasskeySignIn: ($) =>
      PasskeyEntry.guards.Hidden($.model.passkey)
        ? $.model
        : whenStartable($.model, () =>
            $.evolve({ attempt: Attempt.Submitting({ route: "Passkey" }) }).run(
              SignInWithPasskey.make({ redirectUrl: $.props.purpose.target.redirect_url }),
            ),
          ),
    SettledSignInRequest: ($, { route, result }) =>
      whileSubmitting($.model, route, () =>
        $.evolve({
          attempt: SignInRequest.match(result, {
            Accepted: () => ATTEMPT_AFTER_SUCCESS[route],
            Refused: ({ message }) => Attempt.Rejected({ message }),
            Failed: ({ failure }) =>
              Attempt.Rejected({ message: requestFailedTexts($.props.kind, route)[failure] }),
          }),
        }),
      ),
    CompletedLoadPasskeyEntry: ($, { isShown }) =>
      $.evolve({ passkey: isShown ? PasskeyEntry.Shown() : PasskeyEntry.Hidden() }),
    CompletedSignInWithPasskey: ($, { result }) =>
      PasskeySignIn.match(result, {
        SignedIn: ({ redirectUrl }) =>
          $.emit(SignInOrSignUpPageEvents.SignedInWithPasskey({ redirectUrl })),
        Cancelled: () =>
          whileSubmitting($.model, "Passkey", () => $.evolve({ attempt: Attempt.Idle() })),
        Failed: ({ failure }) =>
          whileSubmitting($.model, "Passkey", () =>
            $.evolve({
              attempt: Attempt.Rejected({ message: PASSKEY_SIGN_IN_FAILURE_TEXTS[failure] }),
            }),
          ),
      }),
    RestoredPage: ($) => $.evolve({ attempt: Attempt.Idle() }),
  },
  subscriptions: ({ model }) => [
    Attempt.guards.LeavingForGitHub(model.attempt) &&
      Subscription.make(
        "restoredPage",
        Stream.map(restoredPages, () => SignInOrSignUpPageMessage.RestoredPage()),
      ),
  ],
  head: ($) => canaryHeadOf(maybeCanaryTokenIdOf($.props.canaryTokenId)),
  view: (h, model) => {
    const props: PageProps = h.props;
    return authPageCardView(h, {
      title: TEXTS[props.kind].title(TAIMEI_SERVICES[props.purpose.target.service_name].name),
      description: TEXTS[props.kind].description,
      width: "sm",
      hidden: canaryTokensView(h, maybeCanaryTokenIdOf(props.canaryTokenId)),
      content: [
        ...(Attempt.guards.MagicLinkSent(model.attempt)
          ? [sentView(h, props, model)]
          : [
              magicLinkFormView(h, props, model),
              ...socialSignInView(h, props, model),
              otherPageLinkView(h, props),
            ]),
        maybeAlertTextView(h, maybeAttemptRejection(model.attempt)),
      ],
    });
  },
});

export const SignInOrSignUpPage = SignInOrSignUpPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SendMagicLink.layer,
      StartGitHubSignIn.layer,
      LoadPasskeyEntry.layer,
      SignInWithPasskey.layer,
    ),
  ),
);
