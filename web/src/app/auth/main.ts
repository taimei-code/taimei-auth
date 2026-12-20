import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Layer, Option, Schema } from "effect";
import { Command, Component, Head, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { authErrorView } from "../../auth/pages/AuthError";
import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";
import { redirectUrlAfterAccept } from "../../invitation/redirect-target";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { DocumentNavigation, LeaveToSignIn, ReplaceDocument } from "../document-navigation";
import { documentTitleOf, ERROR_PAGE_NAME } from "../document-title";
import { keyedByProps } from "../keyed-by-props";
import { AuthRoute } from "./route";

const AuthNavigation = Router.navigable(AuthRoute);

const AuthMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AuthRoute },
  LoadedReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  AcceptedInvitationAcceptInvitationPage: { redirectUrl: Schema.String },
  RequiredSignInAcceptInvitationPage: {},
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

const pageNotYetMigratedView = <M>(h: Html.H<M>) => authErrorView(h, Option.none());

export const AuthAppNoDeps = Html.component({
  name: "AuthApp",
  props: Schema.Struct({ route: AuthRoute }),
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
  },
  subscriptions: ({ model }) => [
    Router.subscription(AuthRoute, model.route, (route) => AuthMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [Head.title(documentTitleOf(PAGE_NAME_BY_ROUTE[model.route._tag]))],
  view: (h, model) =>
    AuthRoute.match(model.route, {
      SignIn: () => pageNotYetMigratedView(h),
      SignUp: () => pageNotYetMigratedView(h),
      Reauthenticate: () => pageNotYetMigratedView(h),
      SignUpCompany: () => pageNotYetMigratedView(h),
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
      MfaChallenge: () => pageNotYetMigratedView(h),
      RejectedSignInParams: () => h.div(),
      Error: (route) => authErrorView(h, route.search.reason),
      NotFound: () => authErrorView(h, Option.none()),
    }),
});

export const AuthApp = AuthAppNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadReleasedFeatures.layer, DocumentNavigation)),
);
