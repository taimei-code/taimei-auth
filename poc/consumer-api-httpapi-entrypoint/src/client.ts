import { Effect } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ConsumerApi } from "./contract";

export type Transport = {
  readonly fetch: typeof fetch;
  readonly baseUrl: string | undefined;
  readonly redirect: "manual" | "follow";
};

export const RESPONSE_LIMIT = "1 second";

export const consumerClient = HttpApiClient.make(ConsumerApi, {
  transformClient: HttpClient.timeout(RESPONSE_LIMIT),
});

export const consumerClientAt = (baseUrl: string | undefined) =>
  HttpApiClient.make(ConsumerApi, {
    baseUrl,
    transformClient: HttpClient.timeout(RESPONSE_LIMIT),
  });

export const overTransport =
  (transport: Transport) =>
  <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    effect.pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, transport.fetch),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: transport.redirect }),
    );
