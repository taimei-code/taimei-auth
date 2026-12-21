import { Array, Effect, Option, Predicate, Record, Schema } from "effect";
import { Route } from "effect/ui";

import { AcceptInvitationSearch } from "@core/invitation/accept-path";
import { ReauthenticationSearch, RedirectTarget, SignInParams } from "@core/sign-in-params";

import { ErrorPageReason } from "../../auth/auth-error-reason";
import { parseRedirectTarget } from "../../invitation/redirect-target";

const CHECKED_BY_REDIRECT = {
  checkedBy: Schema.Literal("redirect").pipe(
    Schema.withConstructorDefault(Effect.succeed("redirect" as const)),
  ),
};

const COMPANY_SIGNUP_FALLBACK: RedirectTarget = {
  service_name: "accounts",
  redirect_url: "/account",
};

const authRoutes = {
  SignIn: Route.make("/auth", { params: CHECKED_BY_REDIRECT, search: SignInParams.fields }),
  SignUp: Route.make("/auth/signup", { params: CHECKED_BY_REDIRECT, search: SignInParams.fields }),
  SignUpCompany: Route.make("/auth/signup/company", {
    params: CHECKED_BY_REDIRECT,
    search: RedirectTarget.fields,
  }),
  Reauthenticate: Route.make("/auth/reauthenticate", {
    params: CHECKED_BY_REDIRECT,
    search: ReauthenticationSearch.fields,
  }),
  AcceptInvitation: Route.make("/auth/signup/accept-invitation", {
    params: CHECKED_BY_REDIRECT,
    search: {
      invitation_token: AcceptInvitationSearch.fields.invitation_token,
      service_name: Schema.optional(RedirectTarget.fields.service_name),
      redirect_url: Schema.optional(RedirectTarget.fields.redirect_url),
    },
  }),
  RejectedSignInParams: Route.make("/auth", { params: CHECKED_BY_REDIRECT }),
  MfaChallenge: Route.make("/auth/mfa"),
  Error: Route.make("/auth/error", {
    params: CHECKED_BY_REDIRECT,
    search: { reason: Schema.OptionFromOptional(ErrorPageReason) },
  }),
  NotFound: Route.make("/*"),
};

type RawSearch = Parameters<Route.Redirect["to"]>[1];

const lastValues = (search: RawSearch): Readonly<Record<string, string | undefined>> =>
  Record.map(search, (value) =>
    Predicate.isString(value) ? value : Option.getOrUndefined(Array.last(value)),
  );

const checkedOrRejected = <A>(
  path: string,
  decode: (search: unknown) => Option.Option<A>,
  toRoute: (search: A) => AuthRoute,
) =>
  Route.redirect(path, (_, search) =>
    Option.match(decode(lastValues(search)), {
      onNone: () => AuthRoute.RejectedSignInParams(),
      onSome: toRoute,
    }),
  );

const decodeSignInParams = Schema.decodeUnknownOption(SignInParams);
const decodeErrorPageReason = Schema.decodeUnknownOption(ErrorPageReason);
const decodeAcceptInvitationSearch = Schema.decodeUnknownSync(AcceptInvitationSearch);

export const AuthRoute: Route.Union<typeof authRoutes> = Route.union(
  authRoutes,
  checkedOrRejected("/auth", decodeSignInParams, (search) => AuthRoute.SignIn({ search })),
  checkedOrRejected("/auth/signup", decodeSignInParams, (search) => AuthRoute.SignUp({ search })),
  checkedOrRejected(
    "/auth/reauthenticate",
    Schema.decodeUnknownOption(ReauthenticationSearch),
    (search) => AuthRoute.Reauthenticate({ search }),
  ),
  Route.redirect("/auth/signup/company", (_, search) =>
    AuthRoute.SignUpCompany({
      search: Option.match(decodeSignInParams(lastValues(search)), {
        onNone: () => COMPANY_SIGNUP_FALLBACK,
        onSome: ({ service_name, redirect_url }) => ({ service_name, redirect_url }),
      }),
    }),
  ),
  Route.redirect("/auth/error", (_, search) =>
    AuthRoute.Error({ search: { reason: decodeErrorPageReason(lastValues(search)["reason"]) } }),
  ),
  Route.redirect("/auth/signup/accept-invitation", (_, search) => {
    const { invitation_token, ...target } = decodeAcceptInvitationSearch(lastValues(search));
    return AuthRoute.AcceptInvitation({
      search: { invitation_token, ...parseRedirectTarget(target) },
    });
  }),
);
export type AuthRoute = typeof AuthRoute.Type;

const routesKeepingTypedUrl = (routes: Route.AnyUnion): Route.AnyUnion => ({
  ...routes,
  resolve: (url) =>
    Option.map(routes.resolve(url), (resolved) => ({
      ...resolved,
      redirected: false,
    })),
});

export const AUTH_ROUTER = { routes: routesKeepingTypedUrl(AuthRoute), restore: false } as const;
