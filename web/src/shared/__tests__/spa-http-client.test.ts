import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { HttpClient } from "effect/http";

import { SpaHttpClient } from "../spa-http-client";
import { answeringSpaHttpClient } from "./replying-spa-http-client";

const TRACE_HEADERS = ["traceparent", "b3"] as const;

const readReleasedFeatures = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.releasedFeatures.get();
});

const traceHeadersSent = async (request: typeof readReleasedFeatures) => {
  const sent: Array<ReadonlyArray<string>> = [];
  await Effect.runPromise(
    request.pipe(
      Effect.provide(
        answeringSpaHttpClient((_url, headers) => {
          sent.push(TRACE_HEADERS.filter((name) => headers.has(name)));
          return Response.json(NOTHING_RELEASED);
        }),
      ),
    ),
  );
  return sent;
};

describe("SPA の API の要求が付ける trace の header", () => {
  test("要求に、trace を伝える header (traceparent・b3) を付けない", async () => {
    expect(await traceHeadersSent(readReleasedFeatures)).toEqual([[]]);
  });

  test("呼び手が trace の伝播を明示して有効にした要求にだけ、traceparent と b3 が付く", async () => {
    expect(
      await traceHeadersSent(
        readReleasedFeatures.pipe(Effect.provideService(HttpClient.TracerPropagationEnabled, true)),
      ),
    ).toEqual([["traceparent", "b3"]]);
  });
});
