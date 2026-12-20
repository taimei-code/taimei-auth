import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import { crashView } from "../../shared/crash-view";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { AuthApp } from "./main";
import { AuthRoute } from "./route";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("root element #root not found");
}

Layer.launch(
  BrowserHost.mount(AuthApp, Router.props(AuthRoute), root, { fallback: crashView }).pipe(
    Layer.provide([
      BrowserRouter.layer({ routes: AuthRoute, announce: false }),
      SpaHttpClient.layer(window.location.origin),
    ]),
  ),
).pipe(Effect.runFork);
