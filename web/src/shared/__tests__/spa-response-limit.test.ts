import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Duration, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import { messageOnFailure, UndistinguishedFailure } from "../spa-contract-failure";
import { SPA_RESPONSE_LIMIT, SpaHttpClient } from "../spa-http-client";
import { replyingSpaHttpClient } from "./replying-spa-http-client";

const wire = replyingSpaHttpClient();

const readReleasedFeatures = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.releasedFeatures.get();
}).pipe(
  messageOnFailure({
    failure: UndistinguishedFailure,
    asUnexpected: [],
    toMessage: (failure) => ({ failure }),
  }),
);

const JUST_BEFORE_THE_LIMIT = Duration.subtract(SPA_RESPONSE_LIMIT, Duration.millis(1));

const observe = (steps: (fiber: Fiber.Fiber<unknown>) => Effect.Effect<unknown>) =>
  Effect.runPromise(
    Effect.forkChild(readReleasedFeatures).pipe(
      Effect.flatMap(steps),
      Effect.provide(Layer.merge(wire.layer, TestClock.layer())),
    ),
  );

describe("SPA の API の要求は、上限の時間までに応答が返らないと時間切れで終わる", () => {
  test("応答が返らない要求は、上限の時間を過ぎると時間切れの失敗になる", async () => {
    wire.neverAnswer();
    const outcome = await observe((fiber) =>
      TestClock.adjust(SPA_RESPONSE_LIMIT).pipe(Effect.andThen(Fiber.join(fiber))),
    );
    expect(outcome).toEqual({ failure: "TimedOut" });
  });

  test("上限の 1 ms 手前では、応答が返らない要求はまだ終わらない", async () => {
    wire.neverAnswer();
    const settledEarly = await observe((fiber) =>
      TestClock.adjust(JUST_BEFORE_THE_LIMIT).pipe(Effect.map(() => fiber.pollUnsafe())),
    );
    expect(settledEarly).toBeUndefined();
  });

  test("header を返した後に body を送らない応答も、上限の時間を過ぎると時間切れの失敗になる", async () => {
    wire.stallBodyAfterHeaders();
    const outcome = await observe((fiber) =>
      TestClock.adjust(SPA_RESPONSE_LIMIT).pipe(Effect.andThen(Fiber.join(fiber))),
    );
    expect(outcome).toEqual({ failure: "TimedOut" });
  });

  test("上限の内に返った応答は、成功として読める", async () => {
    wire.answerWith(200, NOTHING_RELEASED);
    const outcome = await observe((fiber) => Fiber.join(fiber));
    expect(outcome).toEqual(NOTHING_RELEASED);
  });

  test("接続の失敗は、時間切れではなく想定外の失敗になる", async () => {
    wire.failToConnect();
    const outcome = await observe((fiber) => Fiber.join(fiber));
    expect(outcome).toEqual({ failure: "Unexpected" });
  });
});
