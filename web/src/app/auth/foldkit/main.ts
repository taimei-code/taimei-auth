import { Effect, Equal, Option, Schema } from "effect";
import { Command, Update } from "foldkit";
import type { Document, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { defineTaggedUnion } from "foldkit/schema";
import { replaceUrl, UrlRequest } from "foldkit/navigation";
import { modifyFields } from "foldkit/struct";
import { Url } from "foldkit/url";

import {
  NOTHING_RELEASED,
  ReleasedFeatures as ReleasedFeaturesSchema,
} from "@core/feature-flag-contract";

import { REAUTHENTICATION_SERVICE, type SignInPurpose } from "@core/sign-in-params";

import * as AuthError from "../../../auth/pages/foldkit/AuthError";
import * as SignInOrSignUp from "../../../auth/pages/foldkit/SignInOrSignUp";
import * as SignUpCompany from "../../../company/pages/foldkit/SignUpCompany";
import * as AcceptInvitation from "../../../invitation/pages/foldkit/AcceptInvitation";
import * as MfaChallenge from "../../../mfa/pages/foldkit/MfaChallenge";
import { accountSignInUrlFrom } from "../../../shared/leave-spa";
import * as ReleasedFeatures from "../../../shared/foldkit/released-features";
import type { SpaHttpClient } from "../../../shared/spa-http-client";
import * as DocumentNavigation from "../../foldkit/document-navigation";
import { documentTitleOf, ERROR_PAGE_NAME } from "../../document-title";
import { screenFoldOf } from "../../screen-fold";
import { AuthRoute, errorRouter, signInRouter, signUpRouter, urlToAuthRoute } from "./route";

const SignInOrSignUpRoute = AuthRoute.subset(SignInOrSignUp.SignKind.literals);
type SignInOrSignUpRoute = typeof SignInOrSignUpRoute.Type;

const AuthScreen = defineTaggedUnion({
  SignInOrSignUp: { route: SignInOrSignUpRoute, model: SignInOrSignUp.Model },
  SignUpCompany: { route: AuthRoute.subset(["SignUpCompany"]), model: SignUpCompany.Model },
  AcceptInvitation: {
    route: AuthRoute.subset(["AcceptInvitation"]),
    model: AcceptInvitation.Model,
  },
  MfaChallenge: { route: AuthRoute.subset(["MfaChallenge"]), model: MfaChallenge.Model },
  RejectedSignInParams: { route: AuthRoute.subset(["RejectedSignInParams"]) },
  Error: { route: AuthRoute.subset(["Error"]) },
  NotFound: { route: AuthRoute.subset(["NotFound"]) },
});
type AuthScreen = typeof AuthScreen.Type;

export const Model = Schema.Struct({
  origin: Schema.String,
  pageVisit: Schema.Int,
  screen: AuthScreen,
  releasedFeatures: ReleasedFeaturesSchema,
});
export type Model = typeof Model.Type;

export const Message = defineMessageUnion({
  GotDocumentNavigationMessage: { message: DocumentNavigation.Message },
  ClickedLink: { request: UrlRequest },
  ChangedUrl: { url: Url },
  CompletedRedirectToInvalidRedirectUrlError: {},
  GotReleasedFeaturesMessage: { message: ReleasedFeatures.Message },
  GotSignInOrSignUpMessage: { message: SignInOrSignUp.Message },
  GotSignUpCompanyMessage: { message: SignUpCompany.Message },
  GotAcceptInvitationMessage: { message: AcceptInvitation.Message },
  GotMfaChallengeMessage: { message: MfaChallenge.Message },
});
export type Message = typeof Message.Type;

type UpdateReturn = Update.Return<Model, Message, SpaHttpClient>;

const navigate = (command: Command.Command<DocumentNavigation.Message>) =>
  Command.mapMessage(command, (message) => Message.GotDocumentNavigationMessage({ message }));

export const RedirectToInvalidRedirectUrlError = Command.define(
  "RedirectToInvalidRedirectUrlError",
  {
    messages: [Message.CompletedRedirectToInvalidRedirectUrlError],
    execute: replaceUrl(errorRouter({ reason: Option.some("invalid_redirect_url") })).pipe(
      Effect.as(Message.CompletedRedirectToInvalidRedirectUrlError()),
    ),
  },
);

const loadReleasedFeatures = () =>
  Command.mapMessage(ReleasedFeatures.LoadReleasedFeatures(), (message) =>
    Message.GotReleasedFeaturesMessage({ message }),
  );

const leaveTo =
  ({ redirectUrl }: Readonly<{ redirectUrl: string }>): Update.Step<Model, Message> =>
  (model) => ({
    model,
    commands: [navigate(DocumentNavigation.ReplaceDocument({ href: redirectUrl }))],
  });

const FIRST_PAGE_VISIT = 1;

type EntryContext = Readonly<{ origin: string; visit: number }>;

type Entered = Readonly<{
  screen: AuthScreen;
  commands?: Update.Commands<Message, SpaHttpClient>;
}>;

const withScreen = (model: Model, screen: AuthScreen): Model =>
  modifyFields(model, { screen: (): AuthScreen => screen });

const screenFold = screenFoldOf({
  read: (model: Model) => Option.some(model.screen),
  write: withScreen,
});

const enterSignInOrSignUp = (
  context: EntryContext,
  route: SignInOrSignUpRoute,
  purpose: SignInPurpose,
  otherPageHref: string,
): Entered => {
  const init_ = SignInOrSignUp.init({
    kind: route._tag,
    purpose,
    origin: context.origin,
    otherPageHref,
    visit: context.visit,
  });
  return {
    screen: AuthScreen.SignInOrSignUp({ route, model: init_.model }),
    commands: Command.mapMessages(init_.commands, (message) =>
      Message.GotSignInOrSignUpMessage({ message }),
    ),
  };
};

const enterSignUpCompany = (
  context: EntryContext,
  route: Extract<AuthRoute, { _tag: "SignUpCompany" }>,
): Entered => {
  const init_ = SignUpCompany.init({ visit: context.visit, redirectUrl: route.redirect_url });
  return {
    screen: AuthScreen.SignUpCompany({ route, model: init_.model }),
    commands: Command.mapMessages(init_.commands, (message) =>
      Message.GotSignUpCompanyMessage({ message }),
    ),
  };
};

const enterAcceptInvitation = (
  context: EntryContext,
  route: Extract<AuthRoute, { _tag: "AcceptInvitation" }>,
): Entered => {
  const init_ = AcceptInvitation.init({
    visit: context.visit,
    redirectUrl: route.redirect_url,
    invitationToken: route.invitation_token,
  });
  return {
    screen: AuthScreen.AcceptInvitation({ route, model: init_.model }),
    commands: Command.mapMessages(init_.commands, (message) =>
      Message.GotAcceptInvitationMessage({ message }),
    ),
  };
};

const enterMfaChallenge = (
  context: EntryContext,
  route: Extract<AuthRoute, { _tag: "MfaChallenge" }>,
): Entered => {
  const init_ = MfaChallenge.init({
    visit: context.visit,
    signInHref: accountSignInUrlFrom(context.origin),
  });
  return {
    screen: AuthScreen.MfaChallenge({ route, model: init_.model }),
    commands: Command.mapMessages(init_.commands, (message) =>
      Message.GotMfaChallengeMessage({ message }),
    ),
  };
};

const enterScreen = (route: AuthRoute, context: EntryContext): Entered =>
  AuthRoute.match<Entered>(route, {
    SignIn: (signIn) =>
      enterSignInOrSignUp(
        context,
        signIn,
        signIn.purpose,
        signUpRouter({ purpose: signIn.purpose }),
      ),
    SignUp: (signUp) =>
      enterSignInOrSignUp(
        context,
        signUp,
        signUp.purpose,
        signInRouter({ purpose: signUp.purpose }),
      ),
    Reauthenticate: (reauthenticate) =>
      enterSignInOrSignUp(
        context,
        reauthenticate,
        {
          type: "Ordinary",
          target: {
            service_name: REAUTHENTICATION_SERVICE,
            redirect_url: reauthenticate.redirect_url,
          },
        },
        reauthenticate.redirect_url,
      ),
    RejectedSignInParams: (rejected) => ({
      screen: AuthScreen.RejectedSignInParams({ route: rejected }),
      commands: [RedirectToInvalidRedirectUrlError()],
    }),
    SignUpCompany: (signUpCompany) => enterSignUpCompany(context, signUpCompany),
    AcceptInvitation: (acceptInvitation) => enterAcceptInvitation(context, acceptInvitation),
    MfaChallenge: (mfaChallenge) => enterMfaChallenge(context, mfaChallenge),
    Error: (error) => ({ screen: AuthScreen.Error({ route: error }) }),
    NotFound: (notFound) => ({ screen: AuthScreen.NotFound({ route: notFound }) }),
  });

const canaryIconRemovalsOnLeaving = (leaving: AuthScreen, entering: AuthScreen) =>
  AuthScreen.guards.SignInOrSignUp(leaving) && !AuthScreen.guards.SignInOrSignUp(entering)
    ? Command.mapMessages([SignInOrSignUp.RemoveCanaryIcon()], (message) =>
        Message.GotSignInOrSignUpMessage({ message }),
      )
    : [];

const enterRoute = (model: Model, route: AuthRoute): UpdateReturn => {
  const visit = model.pageVisit + 1;
  const entered = enterScreen(route, { origin: model.origin, visit });
  return {
    model: modifyFields(withScreen(model, entered.screen), { pageVisit: () => visit }),
    commands: [
      ...canaryIconRemovalsOnLeaving(model.screen, entered.screen),
      ...(entered.commands ?? []),
    ],
  };
};

export const init = (url: Url): UpdateReturn => {
  const origin = DocumentNavigation.originOf(url);
  const entered = enterScreen(urlToAuthRoute(url), { origin, visit: FIRST_PAGE_VISIT });
  return {
    model: {
      origin,
      pageVisit: FIRST_PAGE_VISIT,
      screen: entered.screen,
      releasedFeatures: NOTHING_RELEASED,
    },
    commands: [loadReleasedFeatures(), ...(entered.commands ?? [])],
  };
};

const foldSignInOrSignUp = Update.foldChild({
  update: SignInOrSignUp.update,
  ...screenFold(AuthScreen.guards.SignInOrSignUp),
  toParentMessage: (message) => Message.GotSignInOrSignUpMessage({ message }),
  foldOutMessage: SignInOrSignUp.OutMessage.match<Update.Step<Model, Message>>({
    SignedInWithPasskey: leaveTo,
  }),
});

const foldSignUpCompanyOutMessage = SignUpCompany.OutMessage.match<Update.Step<Model, Message>>({
  ConfirmedCompanyMembership: leaveTo,
  RequiredSignIn: () => (model) => ({
    model,
    commands: [navigate(DocumentNavigation.LeaveToSignIn())],
  }),
  SignedOut: () => (model) => ({
    model,
    commands: [
      navigate(DocumentNavigation.LoadDocument({ href: accountSignInUrlFrom(model.origin) })),
    ],
  }),
});

const foldSignUpCompany = Update.foldChild({
  update: SignUpCompany.update,
  ...screenFold(AuthScreen.guards.SignUpCompany),
  toParentMessage: (message) => Message.GotSignUpCompanyMessage({ message }),
  foldOutMessage: foldSignUpCompanyOutMessage,
});

const foldAcceptInvitationOutMessage = AcceptInvitation.OutMessage.match<
  Update.Step<Model, Message>
>({
  AcceptedInvitation: leaveTo,
  RequiredSignIn: () => (model) => ({
    model,
    commands: [navigate(DocumentNavigation.LeaveToSignIn())],
  }),
});

const foldAcceptInvitation = Update.foldChild({
  update: AcceptInvitation.update,
  ...screenFold(AuthScreen.guards.AcceptInvitation),
  toParentMessage: (message) => Message.GotAcceptInvitationMessage({ message }),
  foldOutMessage: foldAcceptInvitationOutMessage,
});

const foldMfaChallenge = Update.foldChild({
  update: MfaChallenge.update,
  ...screenFold(AuthScreen.guards.MfaChallenge),
  toParentMessage: (message) => Message.GotMfaChallengeMessage({ message }),
  foldOutMessage: MfaChallenge.OutMessage.match<Update.Step<Model, Message>>({
    PassedChallenge: leaveTo,
  }),
});

const isAuthRouteUrl = (url: Url): boolean => !AuthRoute.guards.NotFound(urlToAuthRoute(url));

const followLink = (model: Model, request: UrlRequest): UpdateReturn => ({
  model,
  commands: [navigate(DocumentNavigation.commandForLink(request, isAuthRouteUrl))],
});

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotDocumentNavigationMessage: () => ({ model }),
    ClickedLink: ({ request }) => followLink(model, request),
    ChangedUrl: ({ url }) => {
      const route = urlToAuthRoute(url);
      return Equal.equals(model.screen.route, route) ? { model } : enterRoute(model, route);
    },
    CompletedRedirectToInvalidRedirectUrlError: () => ({ model }),
    GotReleasedFeaturesMessage: ({ message: releasedFeaturesMessage }) => ({
      model: modifyFields(model, {
        releasedFeatures: () => ReleasedFeatures.releasedFeaturesOf(releasedFeaturesMessage),
      }),
    }),
    GotSignInOrSignUpMessage: ({ message: pageMessage }) => foldSignInOrSignUp(model, pageMessage),
    GotSignUpCompanyMessage: ({ message: pageMessage }) => foldSignUpCompany(model, pageMessage),
    GotAcceptInvitationMessage: ({ message: pageMessage }) =>
      foldAcceptInvitation(model, pageMessage),
    GotMfaChallengeMessage: ({ message: pageMessage }) => foldMfaChallenge(model, pageMessage),
  });

const pageView = (model: Model, h: HtmlBuilder<Message>) =>
  AuthScreen.match(model.screen, {
    SignInOrSignUp: ({ model: pageModel }) =>
      h.submodel({
        slotId: "sign-in-or-sign-up",
        view: SignInOrSignUp.view,
        model: pageModel,
        toParentMessage: (message) => Message.GotSignInOrSignUpMessage({ message }),
      }),
    SignUpCompany: ({ model: pageModel }) =>
      h.submodel({
        slotId: "sign-up-company",
        view: SignUpCompany.view,
        model: pageModel,
        toParentMessage: (message) => Message.GotSignUpCompanyMessage({ message }),
      }),
    AcceptInvitation: ({ model: pageModel }) =>
      h.submodel({
        slotId: "accept-invitation",
        view: AcceptInvitation.view,
        model: pageModel,
        toParentMessage: (message) => Message.GotAcceptInvitationMessage({ message }),
      }),
    MfaChallenge: ({ model: pageModel }) =>
      h.submodel({
        slotId: "mfa-challenge",
        view: MfaChallenge.view,
        model: pageModel,
        toParentMessage: (message) => Message.GotMfaChallengeMessage({ message }),
      }),
    RejectedSignInParams: () => h.div([]),
    Error: ({ route }) => AuthError.view(route.reason, h),
    NotFound: () => AuthError.view(Option.none(), h),
  });

const PAGE_NAME_BY_ROUTE: Record<AuthRoute["_tag"], string> = {
  SignIn: "ログイン",
  SignUp: "新規登録",
  SignUpCompany: "事業所の登録",
  Reauthenticate: "もう一度ログイン",
  AcceptInvitation: "招待の受諾",
  RejectedSignInParams: ERROR_PAGE_NAME,
  MfaChallenge: "多要素認証 (MFA)",
  Error: ERROR_PAGE_NAME,
  NotFound: ERROR_PAGE_NAME,
};

export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: documentTitleOf(PAGE_NAME_BY_ROUTE[model.screen.route._tag]),
  body: pageView(model, h),
});
