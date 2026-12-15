import { Effect, Layer } from "effect";
import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServer,
} from "effect/http";
import { HttpApiBuilder, HttpApiClient } from "effect/http-api";
import {
  BASE_PARTS,
  contractOf,
  contractWithPingOf,
  type Parts,
  Unauthorized,
} from "./test-contract";

const VALID_TOKEN = "valid";
export const ACTIVE_REF = `ref_${"a".repeat(24)}`;
const REMOVED_REF = `ref_${"D".repeat(24)}`;
const MISSING_REF = `ref_${"u".repeat(24)}`;

const PROBE_HEADER = "x-probe";
const BASE_URL = "http://in-process";

export const PROBE_NAMES = [
  "authorized",
  "no-token",
  "other-token",
  "found",
  "removed",
  "missing",
  "found-at-limit",
  "found-longest-id",
] as const;

type ProbeName = (typeof PROBE_NAMES)[number];

export type Answers = Readonly<Record<ProbeName, Effect.Effect<unknown, unknown>>>;

export const READING_ANSWER = {
  current: { ref: ACTIVE_REF },
  level: "high",
  flagged: false,
};

export const BASE_ANSWERS: Answers = {
  authorized: Effect.succeed(READING_ANSWER),
  "no-token": Effect.fail(new Unauthorized()),
  "other-token": Effect.fail(new Unauthorized()),
  found: Effect.succeed({ _tag: "Found", ids: ["id-1"] }),
  removed: Effect.succeed({ _tag: "Removed" }),
  missing: Effect.succeed({ _tag: "Missing" }),
  "found-at-limit": Effect.succeed({ _tag: "Found", ids: [] }),
  "found-longest-id": Effect.succeed({ _tag: "Found", ids: [] }),
};

type Server = {
  readonly handler: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
};

const answerFor = (answers: Answers, request: { readonly headers: Record<string, string> }) =>
  Effect.fromNullishOr(
    new Map(Object.entries(answers)).get(request.headers[PROBE_HEADER] ?? ""),
  ).pipe(Effect.orDie, Effect.flatten);

const serverOf = (parts: Parts, answers: Answers): Server => {
  const api = contractWithPingOf(parts);
  return HttpRouter.toWebHandler(
    HttpApiBuilder.layer(api).pipe(
      Layer.provide(
        HttpApiBuilder.group(api, "reader", (handlers) =>
          handlers
            .handle("read", ({ request }) => answerFor(answers, request))
            .handle("check", ({ request }) => answerFor(answers, request).pipe(Effect.orDie))
            .handle("ping", () => Effect.succeed({ ok: true })),
        ),
      ),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
};

const inProcessHttpClient = (handler: Server["handler"]) =>
  HttpClient.make((request) =>
    HttpClientRequest.toWeb(request).pipe(
      Effect.flatMap((web) => Effect.promise(() => handler(web))),
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
      Effect.orDie,
    ),
  );

const BASE_API = contractOf(BASE_PARTS);

const callOf = Effect.fnUntraced(function* (probe: ProbeName) {
  const client = yield* HttpApiClient.make(BASE_API, {
    baseUrl: BASE_URL,
    transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader(PROBE_HEADER, probe)),
  });
  switch (probe) {
    case "authorized":
      return yield* client.reader.read({ headers: { token: VALID_TOKEN } });
    case "no-token":
      return yield* client.reader.read({ headers: {} });
    case "other-token":
      return yield* client.reader.read({ headers: { token: "other" } });
    case "found":
      return yield* client.reader.check({ payload: { ref: ACTIVE_REF, ids: ["id-1", "id-9"] } });
    case "removed":
      return yield* client.reader.check({ payload: { ref: REMOVED_REF, ids: ["id-1", "id-9"] } });
    case "missing":
      return yield* client.reader.check({ payload: { ref: MISSING_REF, ids: ["id-1", "id-9"] } });
    case "found-at-limit":
      return yield* client.reader.check({
        payload: {
          ref: ACTIVE_REF,
          ids: Array.from({ length: BASE_PARTS.maxIds }, (_, index) => `id-${index}`),
        },
      });
    case "found-longest-id":
      return yield* client.reader.check({
        payload: { ref: ACTIVE_REF, ids: ["x".repeat(BASE_PARTS.maxIdLength)] },
      });
  }
});

const talksOver = (server: Server, probe: ProbeName): Promise<boolean> =>
  callOf(probe).pipe(
    Effect.match({
      onSuccess: () => true,
      onFailure: (error) => error instanceof Unauthorized,
    }),
    Effect.provideService(HttpClient.HttpClient, inProcessHttpClient(server.handler)),
    Effect.runPromise,
  );

export const probesTalkingTo = async (
  parts: Parts,
  answers: Answers,
): Promise<ReadonlyArray<ProbeName>> => {
  const server = serverOf(parts, answers);
  try {
    const talks = await Promise.all(PROBE_NAMES.map((probe) => talksOver(server, probe)));
    return PROBE_NAMES.filter((_probe, index) => talks[index]);
  } finally {
    await server.dispose();
  }
};
