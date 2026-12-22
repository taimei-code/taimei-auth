import { describe, test } from "bun:test";
import { Effect, Redacted } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  CopyResultMessage,
  CopyResultNoDeps,
  CopyText,
  WaitBeforeHidingCopyResult,
} from "../copy-result";
import { button, SECRET } from "../../shared/__tests__/mfa-screen";

const LABEL = "secret をコピー";

const opened = HtmlScene.make(CopyResultNoDeps, { text: Redacted.make(SECRET), label: LABEL });

const status = HtmlLocator.role("status");
const copyButton = button(LABEL);
const copyIconSheet = Locator.tag("rect");
const hidden = CopyResultMessage.CompletedWaitBeforeHidingCopyResult();

describe("コピーの結果の表示", () => {
  test("コピーに成功すると、status に「コピーしました」を出してボタンの icon を変え、待った後に戻す", async () => {
    await runScoped(
      Effect.map(opened, (s) => {
        s.expect(status)
          .toHaveText("")
          .expect(copyIconSheet)
          .toExist()
          .click(copyButton)
          .resolve(CopyText, CopyResultMessage.SucceededCopyText())
          .expect(status)
          .toHaveText("コピーしました")
          .expect(copyIconSheet)
          .toBeAbsent()
          .resolve(WaitBeforeHidingCopyResult, hidden)
          .expect(status)
          .toHaveText("")
          .expect(copyIconSheet)
          .toExist();
      }),
    );
  });

  test("コピーに失敗すると、status に「コピーできませんでした」を出し、ボタンの icon は変えない", async () => {
    await runScoped(
      Effect.map(opened, (s) => {
        s.click(copyButton)
          .resolve(CopyText, CopyResultMessage.FailedCopyText())
          .expect(status)
          .toHaveText("コピーできませんでした")
          .expect(copyIconSheet)
          .toExist()
          .resolve(WaitBeforeHidingCopyResult, hidden);
      }),
    );
  });
});
