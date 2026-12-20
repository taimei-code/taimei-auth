import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Layer, Option, type Scope } from "effect";
import { Component, Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import type { TestHost } from "effect/ui/testing";

import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import type { SpaHttpClient } from "../../shared/spa-http-client";
import { AuthAppNoDeps } from "../auth/main";
import { AUTH_ROUTER, AuthRoute } from "../auth/route";
import { LeaveToSignIn, LoadDocument, ReplaceDocument } from "../document-navigation";
import { answeringFetchWith } from "./sign-in-fakes";

export const AUTH_APP_ORIGIN = "http://localhost";

type DocumentLeft =
  | Readonly<{ _tag: "ReplaceDocument"; href: string }>
  | Readonly<{ _tag: "LoadDocument"; href: string }>
  | Readonly<{ _tag: "LeaveToSignIn" }>;

type AuthAppOpened = Readonly<{
  play: AuthAppPlay;
  history: ReturnType<typeof Router.memoryHistory>;
  router: Router.Router;
  documentLeft: ReadonlyArray<DocumentLeft>;
}>;

const authAppLeaving = (documentLeft: Array<DocumentLeft>) =>
  AuthAppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        LoadReleasedFeatures.toLayer(() => Effect.succeed(NOTHING_RELEASED)),
        ReplaceDocument.toLayer(({ href }) =>
          Effect.sync(() => {
            documentLeft.push({ _tag: "ReplaceDocument", href });
          }),
        ),
        LoadDocument.toLayer(({ href }) =>
          Effect.sync(() => {
            documentLeft.push({ _tag: "LoadDocument", href });
          }),
        ),
        LeaveToSignIn.toLayer(() =>
          Effect.sync(() => {
            documentLeft.push({ _tag: "LeaveToSignIn" });
          }),
        ),
      ),
    ),
  );

export const authAppPropsAt = (route: AuthRoute, canaryTokenId?: string) => ({
  route,
  origin: AUTH_APP_ORIGIN,
  canaryTokenId,
});

const mountAuthApp = (documentLeft: Array<DocumentLeft>, canaryTokenId: string | undefined) =>
  HtmlPlay.make(
    authAppLeaving(documentLeft),
    Effect.map(Router.props(AuthRoute), ({ route }) => authAppPropsAt(route, canaryTokenId)),
  );

type AuthAppPlay = Effect.Success<ReturnType<typeof mountAuthApp>>;

type AuthAppFakes = Readonly<{
  spaHttpClient?: Layer.Layer<SpaHttpClient> | undefined;
  session?: unknown;
  canaryTokenId?: string | undefined;
}>;

export const authRouteAt = (pathAndSearch: string) =>
  Option.getOrThrowWith(
    AuthRoute.parse(pathAndSearch),
    () => new Error(`route に当たらない: ${pathAndSearch}`),
  );

export const playAuthAppAt = <A, E>(
  url: string,
  body: (opened: AuthAppOpened) => Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
  fakes: AuthAppFakes = {},
) =>
  Effect.suspend(() => {
    const history = Router.memoryHistory(url);
    const documentLeft: Array<DocumentLeft> = [];
    return Effect.gen(function* () {
      yield* answeringFetchWith(async () => Response.json(fakes.session ?? null));
      const router = yield* Router.Router;
      const play = yield* mountAuthApp(documentLeft, fakes.canaryTokenId);
      return yield* body({ play, history, router, documentLeft });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.memory({ ...AUTH_ROUTER, history }),
          fakes.spaHttpClient ?? replyingSpaHttpClient().layer,
        ),
      ),
    );
  });
