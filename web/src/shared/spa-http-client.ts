import { SpaApi } from "@core/spa-contract";
import { Context, Duration, Effect, flow, Layer, type Schema, Struct } from "effect";
import { FetchHttpClient, HttpClient, type HttpClientError } from "effect/http";
import { HttpApiClient } from "effect/http-api";

type SpaClient = HttpApiClient.ForApi<typeof SpaApi>;

export const SPA_RESPONSE_LIMIT = Duration.seconds(20);

const readBodyWithinLimit = flow(
  HttpClient.tap((response) => response.arrayBuffer),
  HttpClient.timeout(SPA_RESPONSE_LIMIT),
);

const sendEveryChangeToTheEnd = (client: HttpClient.HttpClient) =>
  HttpClient.transform(client, (response, request) =>
    request.method === "GET" ? response : Effect.uninterruptible(response),
  );

const fetchWithoutTraceHeaders = Layer.provide(
  FetchHttpClient.layer,
  Layer.succeed(HttpClient.TracerPropagationEnabled, false),
);

const ANNOUNCED_ENDPOINTS = {
  company: ["add", "update", "delete"],
  membership: ["transferOwnership", "remove"],
  account: ["deleteAccount"],
  mfa: ["activate", "disable"],
} as const;

type Announced = typeof ANNOUNCED_ENDPOINTS;

const SCREEN_ENDPOINTS = {
  company: ["create"],
  membership: ["list", "changeRole"],
  account: ["memberships", "switchCompany", "avatarUploadToken"],
  mfa: ["status", "enroll"],
} as const satisfies {
  readonly [Group in keyof Announced]: ReadonlyArray<
    Exclude<keyof SpaClient[Group], Announced[Group][number]>
  >;
};

type AnnouncedRequests = {
  readonly [Group in keyof Announced]: Pick<
    SpaClient[Group],
    Extract<keyof SpaClient[Group], Announced[Group][number]>
  >;
};

type ScreenRequests = Omit<SpaClient, keyof Announced> & {
  readonly [Group in keyof Announced]: Omit<SpaClient[Group], Announced[Group][number]>;
};

const announcedRequestsOf = (client: SpaClient): AnnouncedRequests => ({
  company: Struct.pick(client.company, ANNOUNCED_ENDPOINTS.company),
  membership: Struct.pick(client.membership, ANNOUNCED_ENDPOINTS.membership),
  account: Struct.pick(client.account, ANNOUNCED_ENDPOINTS.account),
  mfa: Struct.pick(client.mfa, ANNOUNCED_ENDPOINTS.mfa),
});

const screenRequestsOf = (client: SpaClient): ScreenRequests => ({
  ...client,
  company: Struct.pick(client.company, SCREEN_ENDPOINTS.company),
  membership: Struct.pick(client.membership, SCREEN_ENDPOINTS.membership),
  account: Struct.pick(client.account, SCREEN_ENDPOINTS.account),
  mfa: Struct.pick(client.mfa, SCREEN_ENDPOINTS.mfa),
});

export class UnannouncedSpaRequests extends Context.Service<
  UnannouncedSpaRequests,
  AnnouncedRequests
>()("UnannouncedSpaRequests") {}

export class SpaHttpClient extends Context.Service<SpaHttpClient, ScreenRequests>()(
  "SpaHttpClient",
) {
  static readonly layer = (baseUrl: string) =>
    Layer.effectContext(
      Effect.map(
        HttpApiClient.make(SpaApi, {
          baseUrl,
          transformClient: flow(readBodyWithinLimit, sendEveryChangeToTheEnd),
        }),
        (client) =>
          Context.make(SpaHttpClient, screenRequestsOf(client)).pipe(
            Context.add(UnannouncedSpaRequests, announcedRequestsOf(client)),
          ),
      ),
    ).pipe(Layer.provide(fetchWithoutTraceHeaders));
}

export type TransportFailure = HttpClientError.HttpClientError | Schema.SchemaError;

export type DeclaredFailure<
  Group extends keyof SpaClient,
  Endpoint extends keyof SpaClient[Group],
> = SpaClient[Group][Endpoint] extends (...args: never) => Effect.Effect<unknown, infer E, unknown>
  ? Exclude<E, TransportFailure>
  : never;
