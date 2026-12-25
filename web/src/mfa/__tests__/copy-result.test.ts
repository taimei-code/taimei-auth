import { afterAll, describe } from "bun:test";
import { Redacted } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { installClipboard, restoreClipboard } from "../../shared/__tests__/fake-clipboard";
import { it, passes, screenOf, wire } from "../../shared/__tests__/screen";
import { CopyResult } from "../copy-result";

const COPY = HtmlLocator.role("button", { name: "secret をコピー" });
const STATUS = HtmlLocator.role("status");
const COPY_ICON = Locator.tag("rect");

const openCopyResult = () => {
  const api = wire({});
  return screenOf(
    HtmlPlay.make(CopyResult, { text: Redacted.make("copied-text"), label: "secret をコピー" }),
    api,
  );
};

const denied = () => Promise.reject(new Error("denied"));

describe("コピーの結果", () => {
  afterAll(restoreClipboard);

  it.each([
    ["コピーしました", () => Promise.resolve(), 0],
    ["コピーできませんでした", denied, 1],
  ])("「%s」を 3 秒だけ status に出す", function* ([text, writeText, copyIcons]) {
    installClipboard(writeText);
    const { ui } = yield* openCopyResult();
    yield* ui.expect(STATUS).toHaveText("");
    yield* ui.click(COPY);
    yield* ui.expect(STATUS).toHaveText(text);
    yield* ui.expect(COPY_ICON).toHaveCount(copyIcons);
    yield* passes("2999 millis");
    yield* ui.expect(STATUS).toHaveText(text);
    yield* passes("1 millis");
    yield* ui.expect(STATUS).toHaveText("");
    yield* ui.expect(COPY_ICON).toHaveCount(1);
  });

  it("もう一度コピーすると、前のコピーの待ちは新しい結果を消さない", function* () {
    installClipboard();
    const { ui } = yield* openCopyResult();
    yield* ui.click(COPY);
    yield* passes("1 second");
    yield* ui.click(COPY);
    yield* passes("2001 millis");
    yield* ui.expect(STATUS).toHaveText("コピーしました");
    yield* passes("1 second");
    yield* ui.expect(STATUS).toHaveText("");
  });
});
