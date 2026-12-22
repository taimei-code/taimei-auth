import { afterEach, describe, expect, test } from "bun:test";
import { Effect, Fiber, Redacted } from "effect";
import { Command, given, message, model, story } from "foldkit/story";

import { advanceClock, runOnTestHost } from "../../../shared/__tests__/effect-ui-runners";
import {
  CopyText,
  init,
  Message,
  update,
  WaitBeforeHidingCopyResult,
} from "../../foldkit/copy-result";

const SECRET = Redacted.make("JBSWY3DPEHPK3PXP");

describe("コピーの結果", () => {
  test("コピーに成功すると「コピーしました」を出し、待った後に消す", () => {
    story(
      update,
      given(init()),
      message(Message.ClickedCopy({ text: SECRET })),
      Command.resolve(CopyText, Message.SucceededCopyText({ shownAt: 1000 })),
      model((next) => {
        expect(next._tag).toBe("Copied");
      }),
      Command.resolve(
        WaitBeforeHidingCopyResult,
        Message.CompletedWaitBeforeHidingCopyResult({ shownAt: 1000 }),
      ),
      model((next) => {
        expect(next._tag).toBe("Idle");
      }),
    );
  });

  test("コピーに失敗すると「コピーできませんでした」を出す", () => {
    story(
      update,
      given(init()),
      message(Message.ClickedCopy({ text: SECRET })),
      Command.resolve(CopyText, Message.FailedCopyText({ shownAt: 1000 })),
      model((next) => {
        expect(next._tag).toBe("NotCopied");
      }),
      Command.resolve(
        WaitBeforeHidingCopyResult,
        Message.CompletedWaitBeforeHidingCopyResult({ shownAt: 1000 }),
      ),
    );
  });

  test("古いコピーの結果を隠す合図は、新しいコピーの結果を消さない", () => {
    const shownTwice = update(
      update(init(), Message.SucceededCopyText({ shownAt: 1000 })).model,
      Message.SucceededCopyText({ shownAt: 2000 }),
    ).model;
    expect(
      update(shownTwice, Message.CompletedWaitBeforeHidingCopyResult({ shownAt: 1000 })).model._tag,
    ).toBe("Copied");
  });
});

describe("コピーする中身と、結果を出す時間", () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");

  afterEach(() => {
    if (originalClipboard === undefined) {
      Reflect.deleteProperty(globalThis.navigator, "clipboard");
    } else {
      Object.defineProperty(globalThis.navigator, "clipboard", originalClipboard);
    }
  });

  test("渡された文字列をそのままクリップボードに書く", async () => {
    const written: Array<string> = [];
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          written.push(text);
        },
      },
    });
    const message = await Effect.runPromise(CopyText({ text: SECRET }).effect);
    expect(written).toEqual(["JBSWY3DPEHPK3PXP"]);
    expect(message._tag).toBe("SucceededCopyText");
  });

  test("結果は 3 秒たつまで出し、3 秒で消す合図を出す", async () => {
    const finished = await runOnTestHost(
      Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          WaitBeforeHidingCopyResult({ shownAt: 1000 }).effect,
        );
        yield* advanceClock(2999);
        const justBefore = waiting.pollUnsafe() !== undefined;
        yield* advanceClock(1);
        yield* Effect.yieldNow;
        const atThreeSeconds = waiting.pollUnsafe() !== undefined;
        yield* Fiber.interrupt(waiting);
        return { justBefore, atThreeSeconds };
      }),
    );
    expect(finished).toEqual({ justBefore: false, atThreeSeconds: true });
  });
});
