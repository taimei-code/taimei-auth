import { REPORTED_TEXT_MAX_LENGTH } from "@core/client-report/client-report-contract";
import { Unauthorized } from "@core/failures";
import { SpaApi } from "@core/spa-contract";
import { Context, Effect, flow, Option, Schema, Struct } from "effect";
import { HttpClient, type HttpClientError, type HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";

import type { AuthClientFailed } from "./auth-client";
import { type RequestRules, RESPONSE_LIMIT } from "./request-rules";
import type { SessionExpiry } from "./session-expiry";
import { unreadablePositionsOf } from "./unreadable-response";

type SpaClient = HttpApiClient.ForApi<typeof SpaApi>;

const readBodyWithinLimit = flow(
  HttpClient.tap((response) => response.arrayBuffer),
  HttpClient.timeout(RESPONSE_LIMIT),
);

const following =
  ({ read, change }: RequestRules) =>
  (client: HttpClient.HttpClient) =>
    HttpClient.transform(client, (response, request) =>
      request.method === "GET" ? read(response) : change(response),
    );

const ANNOUNCED_ENDPOINTS = {
  company: ["add", "update", "delete"],
  membership: ["transferOwnership", "remove"],
  account: ["deleteAccount"],
  mfa: ["activate"],
  passkey: ["register"],
} as const;

type Announced = typeof ANNOUNCED_ENDPOINTS;

const SCREEN_ENDPOINTS = {
  company: ["create"],
  membership: ["list", "changeRole"],
  account: ["memberships", "switchCompany", "avatarUploadToken"],
  mfa: ["status", "enroll", "disable"],
  passkey: ["list", "registrationOptions", "delete"],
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

type ScreenRequests = Omit<SpaClient, keyof Announced | "clientReport"> & {
  readonly [Group in keyof Announced]: Omit<SpaClient[Group], Announced[Group][number]>;
};

const announcedRequestsOf = (client: SpaClient): AnnouncedRequests => ({
  company: Struct.pick(client.company, ANNOUNCED_ENDPOINTS.company),
  membership: Struct.pick(client.membership, ANNOUNCED_ENDPOINTS.membership),
  account: Struct.pick(client.account, ANNOUNCED_ENDPOINTS.account),
  mfa: Struct.pick(client.mfa, ANNOUNCED_ENDPOINTS.mfa),
  passkey: Struct.pick(client.passkey, ANNOUNCED_ENDPOINTS.passkey),
});

const screenRequestsOf = (client: SpaClient): ScreenRequests => ({
  ...Struct.omit(client, ["clientReport"]),
  company: Struct.pick(client.company, SCREEN_ENDPOINTS.company),
  membership: Struct.pick(client.membership, SCREEN_ENDPOINTS.membership),
  account: Struct.pick(client.account, SCREEN_ENDPOINTS.account),
  mfa: Struct.pick(client.mfa, SCREEN_ENDPOINTS.mfa),
  passkey: Struct.pick(client.passkey, SCREEN_ENDPOINTS.passkey),
});

type Answered = Readonly<{ method: "GET" | "POST"; path: string }>;

const answeredBy = ({ request }: HttpClientResponse.HttpClientResponse): Answered => ({
  method: request.method === "GET" ? "GET" : "POST",
  path: new URL(request.url).pathname.slice(0, REPORTED_TEXT_MAX_LENGTH),
});

const reportUnreadable = (
  clientReport: SpaClient["clientReport"],
  answered: Answered,
  positions: ReadonlyArray<string>,
) =>
  clientReport
    .unreadableResponse({ payload: { ...answered, positions } })
    .pipe(Effect.ignore, Effect.forkDetach({ startImmediately: true }));

const reportingUnreadableTo = (clientReport: SpaClient["clientReport"]) => {
  const lastAnswered = new WeakMap<object, Answered>();
  return {
    remember: HttpClient.tap((response) =>
      Effect.withFiber((fiber) =>
        Effect.sync(() => {
          lastAnswered.set(fiber, answeredBy(response));
        }),
      ),
    ),
    report: <A, E, R>(decoding: Effect.Effect<A, E, R>) =>
      Effect.tapCause(decoding, (cause) =>
        Effect.withFiber((fiber) =>
          Option.match(
            Option.all([
              unreadablePositionsOf(cause),
              Option.fromUndefinedOr(lastAnswered.get(fiber)),
            ]),
            {
              onNone: () => Effect.void,
              onSome: ([positions, answered]) =>
                reportUnreadable(clientReport, answered, positions),
            },
          ),
        ),
      ),
  };
};

const isSessionExpiry = Schema.is(Unauthorized);

const leavingOnSessionExpiry =
  ({ leave }: SessionExpiry["Service"]) =>
  <A, E, R>(decoding: Effect.Effect<A, E, R>) =>
    Effect.catchIf(decoding, isSessionExpiry, () => leave);

export class UnannouncedSpaRequests extends Context.Service<
  UnannouncedSpaRequests,
  AnnouncedRequests
>()("UnannouncedSpaRequests") {}

export class SpaHttpClient extends Context.Service<SpaHttpClient, ScreenRequests>()(
  "SpaHttpClient",
) {}

export const spaRequests = Effect.fnUntraced(function* ({
  baseUrl,
  rules,
  sessionExpiry,
}: Readonly<{ baseUrl: string; rules: RequestRules; sessionExpiry: SessionExpiry["Service"] }>) {
  const { clientReport } = yield* HttpApiClient.make(SpaApi, {
    baseUrl,
    transformClient: readBodyWithinLimit,
  });
  const unreadable = reportingUnreadableTo(clientReport);
  const client = yield* HttpApiClient.make(SpaApi, {
    baseUrl,
    transformClient: flow(readBodyWithinLimit, following(rules), unreadable.remember),
    transformResponse: flow(unreadable.report, leavingOnSessionExpiry(sessionExpiry)),
  });
  return Context.make(SpaHttpClient, screenRequestsOf(client)).pipe(
    Context.add(UnannouncedSpaRequests, announcedRequestsOf(client)),
  );
});

export type TransportFailure =
  HttpClientError.HttpClientError | Schema.SchemaError | AuthClientFailed;

type SettledByClient = TransportFailure | Unauthorized;

export type DeclaredFailure<
  Group extends keyof SpaClient,
  Endpoint extends keyof SpaClient[Group],
> = SpaClient[Group][Endpoint] extends (...args: never) => Effect.Effect<unknown, infer E, unknown>
  ? Exclude<E, SettledByClient>
  : never;
