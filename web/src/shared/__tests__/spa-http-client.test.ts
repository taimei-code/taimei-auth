import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Duration, Effect } from "effect";
import { HttpClient } from "effect/http";

import { SPA_RESPONSE_LIMIT, SpaHttpClient } from "../spa-http-client";
import { advanceClock } from "./effect-ui-runners";
import { arrived, type HeldSpaHttpClient, runHoldingSpaHttpClient } from "./held-spa-http-client";
import { answeringSpaHttpClient, responseWhoseBodyNeverEnds } from "./replying-spa-http-client";

const TRACE_HEADERS = ["traceparent", "b3"] as const;

const readReleasedFeatures = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.releasedFeatures.get();
});

const startMfaEnrollment = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.mfa.enroll();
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

const sendThenInterrupt = (
  api: HeldSpaHttpClient,
  request: Effect.Effect<unknown, unknown, SpaHttpClient>,
) =>
  Effect.gen(function* () {
    const sending = yield* Effect.forkScoped(request.pipe(Effect.provide(api.layer)));
    yield* arrived;
    sending.interruptUnsafe();
    yield* arrived;
    return sending;
  });

const sendBodyNever = (api: HeldSpaHttpClient) =>
  Effect.sync(() => {
    api.requests[0]?.answer(responseWhoseBodyNeverEnds());
  });

describe("SPA の API の要求の中断", () => {
  test("GET でない要求は、呼び手が中断しても送信を abort せず、応答が返るまで終わらない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const sending = yield* sendThenInterrupt(api, startMfaEnrollment);
        expect(api.requests[0]?.signal?.aborted).toBe(false);
        expect(sending.pollUnsafe()).toBeUndefined();
      }),
    );
  });

  test("GET でない要求は、応答の body を読んでいる間に中断しても abort しない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const sending = yield* Effect.forkScoped(
          startMfaEnrollment.pipe(Effect.provide(api.layer)),
        );
        yield* arrived;
        yield* sendBodyNever(api);
        yield* arrived;
        sending.interruptUnsafe();
        yield* arrived;
        expect(sending.pollUnsafe()).toBeUndefined();
        yield* advanceClock(SPA_RESPONSE_LIMIT);
      }),
    );
  });

  test("GET の要求は、呼び手が中断すると送信を abort して終わる", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const sending = yield* sendThenInterrupt(api, readReleasedFeatures);
        expect(api.requests[0]?.signal?.aborted).toBe(true);
        expect(sending.pollUnsafe()).toBeDefined();
      }),
    );
  });

  test("中断を受け付けない GET でない要求も、上限の時間を過ぎると送信を abort して終わる", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const sending = yield* sendThenInterrupt(api, startMfaEnrollment);
        yield* advanceClock(Duration.subtract(SPA_RESPONSE_LIMIT, Duration.millis(1)));
        expect(api.requests[0]?.signal?.aborted).toBe(false);
        yield* advanceClock(Duration.millis(1));
        yield* arrived;
        expect(api.requests[0]?.signal?.aborted).toBe(true);
        expect(sending.pollUnsafe()).toBeDefined();
      }),
    );
  });
});
