import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import { crashView } from "../../shared/crash-view";
import { SessionExpiryLive } from "../../shared/session-expiry";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { AuthApp } from "./main";
import { AUTH_ROUTER, AuthRoute } from "./route";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("root element #root not found");
}

Layer.launch(
  BrowserHost.mount(
    AuthApp,
    Effect.map(Router.props(AuthRoute), (props) => ({
      ...props,
      origin: window.location.origin,
      canaryTokenId: import.meta.env.VITE_CANARY_TOKEN_ID,
    })),
    root,
    { fallback: crashView },
  ).pipe(
    Layer.provide([
      BrowserRouter.layer(AUTH_ROUTER),
      SpaHttpClient.layer(window.location.origin).pipe(Layer.provideMerge(SessionExpiryLive)),
    ]),
  ),
).pipe(Effect.runFork);
