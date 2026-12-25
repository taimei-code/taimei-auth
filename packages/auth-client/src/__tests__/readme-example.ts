declare const authBaseUrl: string;

import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ConsumerApi } from "@taimei-code/auth-client/consumer-api";

const client = Effect.runSync(
  HttpApiClient.make(ConsumerApi, { baseUrl: authBaseUrl }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  ),
);

const checkSession = (cookie: string | undefined) =>
  client.consumer
    .session({ headers: { cookie } })
    .pipe(Effect.catchTag("NotSignedIn", () => Effect.succeed(undefined)));

export { checkSession };
