import { Context, Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { AuthClient, authRequests } from "./auth-client";
import { requestRules } from "./request-rules";
import { SessionExpiry } from "./session-expiry";
import { spaRequests } from "./spa-http-client";

const fetchWithoutTraceHeaders = Layer.provide(
  FetchHttpClient.layer,
  Layer.succeed(HttpClient.TracerPropagationEnabled, false),
);

export const requests = (baseUrl: string) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const rules = yield* requestRules;
      const sessionExpiry = yield* SessionExpiry;
      const send = yield* FetchHttpClient.Fetch;
      return Context.add(
        yield* spaRequests({ baseUrl, rules, sessionExpiry }),
        AuthClient,
        authRequests({ baseUrl, send, rules, sessionExpiry }),
      );
    }),
  ).pipe(Layer.provide(fetchWithoutTraceHeaders));
