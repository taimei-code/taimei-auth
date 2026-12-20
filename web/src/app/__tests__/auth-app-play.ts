import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Layer, Option, type Scope } from "effect";
import { Component, Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import type { TestHost } from "effect/ui/testing";

import { fetchStub, replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import type { SpaHttpClient } from "../../shared/spa-http-client";
import { AuthAppNoDeps } from "../auth/main";
import { AuthRoute } from "../auth/route";
import { LeaveToSignIn, ReplaceDocument } from "../document-navigation";

type DocumentLeft =
  | Readonly<{ _tag: "ReplaceDocument"; href: string }>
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
        LeaveToSignIn.toLayer(() =>
          Effect.sync(() => {
            documentLeft.push({ _tag: "LeaveToSignIn" });
          }),
        ),
      ),
    ),
  );

const mountAuthApp = (documentLeft: Array<DocumentLeft>) =>
  HtmlPlay.make(authAppLeaving(documentLeft), Router.props(AuthRoute));

type AuthAppPlay = Effect.Success<ReturnType<typeof mountAuthApp>>;

type AuthAppFakes = Readonly<{
  spaHttpClient?: Layer.Layer<SpaHttpClient> | undefined;
  session?: unknown;
}>;

const answeringSessionWith = (session: unknown) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch;
      globalThis.fetch = fetchStub(async () => Response.json(session));
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original;
      }),
  );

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
      yield* answeringSessionWith(fakes.session ?? null);
      const router = yield* Router.Router;
      const play = yield* mountAuthApp(documentLeft);
      return yield* body({ play, history, router, documentLeft });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.memory({ routes: AuthRoute, history }),
          fakes.spaHttpClient ?? replyingSpaHttpClient().layer,
        ),
      ),
    );
  });
