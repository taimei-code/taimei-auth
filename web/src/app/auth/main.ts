import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { purposeOf, reauthenticationPurposeOf, type SignInPurpose } from "@core/sign-in-params";
import { Layer, Option, Schema } from "effect";
import { Command, Component, Head, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { authErrorView } from "../../auth/pages/AuthError";
import { SignUpCompanyPage } from "../../company/pages/SignUpCompany";
import { OtherPageLink, type SignKind, SignInOrSignUpPage } from "../../auth/pages/SignInOrSignUp";
import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";
import { redirectUrlAfterAccept } from "../../invitation/redirect-target";
import { accountSignInSearchFrom, accountSignInUrlFrom } from "../../shared/leave-spa";
import { MfaChallengePage } from "../../mfa/pages/MfaChallenge";
import { routeHref } from "../../shared/route-href";
import { LoadReleasedFeatures } from "../../shared/released-features";
import {
  DocumentNavigation,
  LeaveToSignIn,
  LoadDocument,
  ReplaceDocument,
} from "../document-navigation";
import { documentTitleOf, ERROR_PAGE_NAME } from "../document-title";
import { keyedByProps } from "../keyed-by-props";
import { AuthRoute } from "./route";

const AuthNavigation = Router.navigable(AuthRoute);

const AuthMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AuthRoute },
  LoadedReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  AcceptedInvitationAcceptInvitationPage: { redirectUrl: Schema.String },
  RequiredSignInAcceptInvitationPage: {},
  ConfirmedCompanyMembershipSignUpCompanyPage: { redirectUrl: Schema.String },
  RequiredSignInSignUpCompanyPage: {},
  SignedOutSignUpCompanyPage: {},
  PassedChallengeMfaChallengePage: { redirectUrl: Schema.String },
  SignedInWithPasskeySignInOrSignUpPage: { redirectUrl: Schema.String },
});

const signInOrSignUpView = (
  h: Html.H<typeof AuthMessage.Type> & {
    readonly props: Readonly<{ origin: string; canaryTokenId: string | undefined }>;
  },
  page: Readonly<{
    kind: SignKind;
    purpose: SignInPurpose;
    otherPageLink: OtherPageLink;
  }>,
) =>
  SignInOrSignUpPage(h, {
    ...keyedByProps({
      kind: page.kind,
      purpose: page.purpose,
      origin: h.props.origin,
      canaryTokenId: h.props.canaryTokenId,
      otherPageLink: page.otherPageLink,
    }),
    onEmit: {
      SignedInWithPasskey: ({ redirectUrl }) =>
        AuthMessage.SignedInWithPasskeySignInOrSignUpPage({ redirectUrl }),
    },
  });

const loadReleasedFeatures = LoadReleasedFeatures.make().pipe(
  Command.map((releasedFeatures) => AuthMessage.LoadedReleasedFeatures({ releasedFeatures })),
);

const redirectToInvalidRedirectUrlError = AuthNavigation.Error.replace({
  search: { reason: Option.some("invalid_redirect_url") },
}).pipe(Command.asNoop);

const commandsOnEntering = (route: AuthRoute) =>
  AuthRoute.guards.RejectedSignInParams(route) ? [redirectToInvalidRedirectUrlError] : [];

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

export const AuthAppNoDeps = Html.component({
  name: "AuthApp",
  props: Schema.Struct({
    route: AuthRoute,
    origin: Schema.String,
    canaryTokenId: Schema.UndefinedOr(Schema.String),
  }),
  model: Schema.Struct({ route: AuthRoute, releasedFeatures: ReleasedFeatures }),
  message: AuthMessage,
}).make({
  init: ($) =>
    $.set({ route: $.props.route, releasedFeatures: NOTHING_RELEASED }).run(
      loadReleasedFeatures,
      ...commandsOnEntering($.props.route),
    ),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }).run(...commandsOnEntering(route)),
    LoadedReleasedFeatures: ($, { releasedFeatures }) => $.evolve({ releasedFeatures }),
    AcceptedInvitationAcceptInvitationPage: ($, { redirectUrl }) =>
      $.run(ReplaceDocument.make({ href: redirectUrl })),
    RequiredSignInAcceptInvitationPage: ($) => $.run(LeaveToSignIn.make()),
    ConfirmedCompanyMembershipSignUpCompanyPage: ($, { redirectUrl }) =>
      $.run(ReplaceDocument.make({ href: redirectUrl })),
    RequiredSignInSignUpCompanyPage: ($) => $.run(LeaveToSignIn.make()),
    SignedOutSignUpCompanyPage: ($) =>
      $.run(LoadDocument.make({ href: accountSignInUrlFrom($.props.origin) })),
    PassedChallengeMfaChallengePage: ($, { redirectUrl }) =>
      $.run(ReplaceDocument.make({ href: redirectUrl })),
    SignedInWithPasskeySignInOrSignUpPage: ($, { redirectUrl }) =>
      $.run(ReplaceDocument.make({ href: redirectUrl })),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AuthRoute, model.route, (route) => AuthMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [Head.title(documentTitleOf(PAGE_NAME_BY_ROUTE[model.route._tag]))],
  view: (h, model) =>
    AuthRoute.match(model.route, {
      SignIn: (route) =>
        signInOrSignUpView(h, {
          kind: "SignIn",
          purpose: purposeOf(route.search),
          otherPageLink: OtherPageLink.InApp({
            href: routeHref(AuthRoute.SignUp, { search: route.search }),
          }),
        }),
      SignUp: (route) =>
        signInOrSignUpView(h, {
          kind: "SignUp",
          purpose: purposeOf(route.search),
          otherPageLink: OtherPageLink.InApp({
            href: routeHref(AuthRoute.SignIn, { search: route.search }),
          }),
        }),
      Reauthenticate: (route) =>
        signInOrSignUpView(h, {
          kind: "Reauthenticate",
          purpose: reauthenticationPurposeOf(route.search.redirect_url),
          otherPageLink: OtherPageLink.External({ href: route.search.redirect_url }),
        }),
      SignUpCompany: (route) =>
        SignUpCompanyPage(h, {
          ...keyedByProps({ redirectUrl: route.search.redirect_url }),
          onEmit: {
            ConfirmedCompanyMembership: ({ redirectUrl }) =>
              AuthMessage.ConfirmedCompanyMembershipSignUpCompanyPage({ redirectUrl }),
            RequiredSignIn: () => AuthMessage.RequiredSignInSignUpCompanyPage(),
            SignedOut: () => AuthMessage.SignedOutSignUpCompanyPage(),
          },
        }),
      AcceptInvitation: (route) =>
        AcceptInvitationPage(h, {
          ...keyedByProps({
            invitationToken: route.search.invitation_token,
            redirectUrl: redirectUrlAfterAccept(route.search),
          }),
          onEmit: {
            AcceptedInvitation: ({ redirectUrl }) =>
              AuthMessage.AcceptedInvitationAcceptInvitationPage({ redirectUrl }),
            RequiredSignIn: () => AuthMessage.RequiredSignInAcceptInvitationPage(),
          },
        }),
      MfaChallenge: () =>
        MfaChallengePage(h, {
          ...keyedByProps({
            signInHref: routeHref(AuthRoute.SignIn, {
              search: accountSignInSearchFrom(h.props.origin),
            }),
          }),
          onEmit: {
            PassedChallenge: ({ redirectUrl }) =>
              AuthMessage.PassedChallengeMfaChallengePage({ redirectUrl }),
          },
        }),
      RejectedSignInParams: () => h.div(),
      Error: (route) => authErrorView(h, route.search.reason),
      NotFound: () => authErrorView(h, Option.none()),
    }),
});

export const AuthApp = AuthAppNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadReleasedFeatures.layer, DocumentNavigation)),
);
