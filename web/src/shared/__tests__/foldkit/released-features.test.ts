import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";

import { Message, releasedFeaturesOf } from "../../foldkit/released-features";

describe("公開している機能の読み出しの結果", () => {
  test.each([
    "TimedOut",
    "Unexpected",
  ] as const)("読み出しが %s の失敗で終わると、何も公開していないとして扱う", (failure) => {
    expect(releasedFeaturesOf(Message.FailedLoadReleasedFeatures({ failure }))).toEqual(
      NOTHING_RELEASED,
    );
  });
});
