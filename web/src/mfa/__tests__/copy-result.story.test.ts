import { afterEach, describe, expect, test } from "bun:test";
import { Effect, Fiber, Redacted } from "effect";
import { HtmlPlay } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  CopyResult,
  CopyResultMessage,
  CopyResultNoDeps,
  CopyText,
  WaitBeforeHidingCopyResult,
} from "../copy-result";
import {
  installClipboard,
  recordingClipboard,
  restoreClipboard,
} from "../../shared/__tests__/fake-clipboard";
import { COPIED, COPY_SECRET, SECRET } from "../../shared/__tests__/mfa-screen";

const props = { text: Redacted.make(SECRET), label: "secret をコピー" };

afterEach(restoreClipboard);

const copying = Effect.map(Story.make(CopyResultNoDeps, props), (s) =>
  s.send(CopyResultMessage.ClickedCopy()),
);

describe("コピーの結果", () => {
  test("コピーに成功すると「コピーしました」を出し、待った後に消す", async () => {
    await runScoped(
      Effect.map(copying, (s) => {
        s.resolve(CopyText, CopyResultMessage.SucceededCopyText());
        expect(s.model.shown._tag).toBe("Copied");
        s.resolve(
          WaitBeforeHidingCopyResult,
          CopyResultMessage.CompletedWaitBeforeHidingCopyResult(),
        );
        expect(s.model.shown._tag).toBe("Idle");
      }),
    );
  });

  test("コピーに失敗すると「コピーできませんでした」を出す", async () => {
    await runScoped(
      Effect.map(copying, (s) => {
        s.resolve(CopyText, CopyResultMessage.FailedCopyText());
        expect(s.model.shown._tag).toBe("NotCopied");
        s.resolve(
          WaitBeforeHidingCopyResult,
          CopyResultMessage.CompletedWaitBeforeHidingCopyResult(),
        );
      }),
    );
  });

  test("古いコピーの結果を隠す合図は、新しいコピーの結果を消さない", async () => {
    installClipboard();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CopyResult, props);
        yield* play.click(COPY_SECRET);
        yield* advanceClock(1000);
        yield* play.click(COPY_SECRET);
        yield* advanceClock(2001);
        yield* play.expect(COPIED).toExist();
        yield* advanceClock(1000);
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });
});

describe("コピーする中身と、結果を出す時間", () => {
  test("渡された文字列をそのままクリップボードに書く", async () => {
    const written = recordingClipboard();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CopyResult, props);
        yield* play.click(COPY_SECRET);
        yield* play.expect(COPIED).toExist();
        expect(written).toEqual([SECRET]);
      }),
    );
  });

  test("結果は 3 秒たつまで出し、3 秒で消す合図を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          WaitBeforeHidingCopyResult.make().effect.pipe(
            Effect.provide(WaitBeforeHidingCopyResult.layer),
          ),
        );
        yield* advanceClock(2999);
        expect(waiting.pollUnsafe()).toBeUndefined();
        yield* advanceClock(1);
        expect(yield* Fiber.join(waiting)).toEqual(
          CopyResultMessage.CompletedWaitBeforeHidingCopyResult(),
        );
      }),
    );
  });
});
