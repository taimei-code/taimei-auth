import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Layer } from "effect";

import {
  LoadReleasedFeatures,
  ReleasedFeaturesOutcome,
  releasedFeaturesOf,
} from "../released-features";
import { answeringSpaHttpClient } from "./replying-spa-http-client";

const loadAnsweredWith = (answer: () => Response) =>
  LoadReleasedFeatures.make().effect.pipe(
    Effect.provide(LoadReleasedFeatures.layer.pipe(Layer.provide(answeringSpaHttpClient(answer)))),
    Effect.runPromise,
  );

describe("公開している機能の読み出しの結果", () => {
  test.each([
    "TimedOut",
    "Unexpected",
  ] as const)("読み出しが %s の失敗で終わると、何も公開していないとして扱う", (failure) => {
    expect(
      releasedFeaturesOf(ReleasedFeaturesOutcome.FailedLoadReleasedFeatures({ failure })),
    ).toEqual(NOTHING_RELEASED);
  });

  test("読み出しが成功すると、読んだ値をそのまま公開している機能とする", () => {
    expect(
      releasedFeaturesOf(
        ReleasedFeaturesOutcome.SucceededLoadReleasedFeatures({
          releasedFeatures: NOTHING_RELEASED,
        }),
      ),
    ).toEqual(NOTHING_RELEASED);
  });
});

describe("LoadReleasedFeatures の body", () => {
  test("API が 500 を返すと、何も公開していないとして返す", async () => {
    expect(await loadAnsweredWith(() => new Response(null, { status: 500 }))).toEqual(
      NOTHING_RELEASED,
    );
  });

  test("API が公開中の機能を返すと、その値を返す", async () => {
    expect(await loadAnsweredWith(() => Response.json(NOTHING_RELEASED))).toEqual(NOTHING_RELEASED);
  });
});
