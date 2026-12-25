import { Context, Effect, Layer } from "effect";
import { Component, Router } from "effect/ui";
import type { HtmlHead } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";

import { passes, screenOf, type Wire, wire } from "../../shared/__tests__/screen";
import { LoadReleasedFeatures } from "../released-features";
import { AuthAppNoDeps } from "../auth/main";
import { AUTH_ROUTER, AuthRoute } from "../auth/route";
import { type DocumentLeft, recordingDocumentNavigation } from "./document-navigation-fakes";

export const APP_ORIGIN = "http://localhost";

export const openAuthApp = (url: string, api: Wire = wire({}), canaryTokenId?: string) =>
  Effect.gen(function* () {
    const history = Router.memoryHistory(url);
    const left: DocumentLeft[] = [];
    const context = yield* Layer.build(
      Layer.mergeAll(Router.memory({ ...AUTH_ROUTER, history }), api.layer),
    );
    const app = AuthAppNoDeps.pipe(
      Component.provide(
        Layer.mergeAll(
          LoadReleasedFeatures.layer,
          recordingDocumentNavigation((departure) => left.push(departure)),
        ),
      ),
    );
    const screen = yield* screenOf(
      HtmlPlay.make(
        app,
        Effect.map(Router.props(AuthRoute), ({ route }) => ({
          route,
          origin: APP_ORIGIN,
          canaryTokenId,
        })),
      ).pipe(Effect.provideContext(context)),
      api,
    );
    const router = Context.get(context, Router.Router);
    const moved = <E, R>(move: Effect.Effect<void, E, R>) => move.pipe(Effect.andThen(passes(0)));
    return {
      ...screen,
      history,
      left,
      title: () => screen.head<HtmlHead.HtmlHead>().title,
      icons: () => screen.head<HtmlHead.HtmlHead>().links,
      go: (to: string) => moved(router.navigate(to)),
      back: moved(router.back),
    };
  });
