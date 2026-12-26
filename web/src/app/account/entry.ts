import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import { crashView } from "../../shared/crash-view";
import { SessionExpiryLive } from "../../shared/session-expiry";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { AccountApp } from "./main";
import { ACCOUNT_ROUTER, AccountRoute } from "./route";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("root element #root not found");
}

Layer.launch(
  BrowserHost.mount(AccountApp, Router.props(AccountRoute), root, { fallback: crashView }).pipe(
    Layer.provide([
      BrowserRouter.layer(ACCOUNT_ROUTER),
      SpaHttpClient.layer(window.location.origin).pipe(Layer.provideMerge(SessionExpiryLive)),
    ]),
  ),
).pipe(Effect.runFork);
