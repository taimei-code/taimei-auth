import { SpaApi } from "@core/spa-contract";
import { Context, Duration, type Effect, flow, Layer, type Schema } from "effect";
import { FetchHttpClient, HttpClient, type HttpClientError } from "effect/http";
import { HttpApiClient } from "effect/http-api";

type SpaClient = HttpApiClient.ForApi<typeof SpaApi>;

export const SPA_RESPONSE_LIMIT = Duration.seconds(20);

const readBodyWithinLimit = flow(
  HttpClient.tap((response) => response.arrayBuffer),
  HttpClient.timeout(SPA_RESPONSE_LIMIT),
);

const fetchWithoutTraceHeaders = Layer.provide(
  FetchHttpClient.layer,
  Layer.succeed(HttpClient.TracerPropagationEnabled, false),
);

export class SpaHttpClient extends Context.Service<SpaHttpClient, SpaClient>()("SpaHttpClient") {
  static readonly layer = (baseUrl: string) =>
    Layer.effect(
      SpaHttpClient,
      HttpApiClient.make(SpaApi, { baseUrl, transformClient: readBodyWithinLimit }),
    ).pipe(Layer.provide(fetchWithoutTraceHeaders));
}

export type TransportFailure = HttpClientError.HttpClientError | Schema.SchemaError;

export type DeclaredFailure<
  Group extends keyof SpaClient,
  Endpoint extends keyof SpaClient[Group],
> = SpaClient[Group][Endpoint] extends (...args: never) => Effect.Effect<unknown, infer E, unknown>
  ? Exclude<E, TransportFailure>
  : never;
