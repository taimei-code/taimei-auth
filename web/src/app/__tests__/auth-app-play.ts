import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Option, type Scope } from "effect";
import { Component, Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import type { TestHost } from "effect/ui/testing";

import { LoadReleasedFeatures } from "../../shared/released-features";
import { AuthAppNoDeps } from "../auth/main";
import { AuthRoute } from "../auth/route";

const AuthAppReleasingNothing = AuthAppNoDeps.pipe(
  Component.provide(LoadReleasedFeatures.toLayer(() => Effect.succeed(NOTHING_RELEASED))),
);

const mountAuthApp = HtmlPlay.make(AuthAppReleasingNothing, Router.props(AuthRoute));

type AuthAppOpened = Readonly<{
  play: Effect.Success<typeof mountAuthApp>;
  history: ReturnType<typeof Router.memoryHistory>;
  router: Router.Router;
}>;

export const authRouteAt = (pathAndSearch: string) =>
  Option.getOrThrowWith(
    AuthRoute.parse(pathAndSearch),
    () => new Error(`route に当たらない: ${pathAndSearch}`),
  );

export const playAuthAppAt = <A, E>(
  url: string,
  body: (opened: AuthAppOpened) => Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
) =>
  Effect.suspend(() => {
    const history = Router.memoryHistory(url);
    return Effect.gen(function* () {
      const router = yield* Router.Router;
      const play = yield* mountAuthApp;
      return yield* body({ play, history, router });
    }).pipe(Effect.provide(Router.memory({ routes: AuthRoute, history })));
  });
