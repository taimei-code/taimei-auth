import { describe, test } from "bun:test";
import { Redacted } from "effect";
import {
  click,
  Command,
  expect,
  given,
  role,
  scene,
  selector,
  withViewInputs,
} from "foldkit/scene";

import {
  CopyText,
  init,
  Message,
  update,
  view,
  WaitBeforeHidingCopyResult,
} from "../../foldkit/copy-result";

const LABEL = "secret をコピー";

const copyResult = {
  update,
  view: withViewInputs(view, { text: Redacted.make("JBSWY3DPEHPK3PXP"), label: LABEL })({}),
};

const copyButton = role("button", { name: LABEL });
const copyIconSheet = selector("button rect");
const hidden = Command.resolve(
  WaitBeforeHidingCopyResult,
  Message.CompletedWaitBeforeHidingCopyResult({ shownAt: 1000 }),
);

describe("コピーの結果の表示", () => {
  test("コピーに成功すると、status に「コピーしました」を出してボタンの icon を変え、待った後に戻す", () => {
    scene(
      copyResult,
      given(init()),
      expect(role("status")).toHaveText(""),
      expect(copyIconSheet).toExist(),
      click(copyButton),
      Command.resolve(CopyText, Message.SucceededCopyText({ shownAt: 1000 })),
      expect(role("status")).toHaveText("コピーしました"),
      expect(copyIconSheet).toBeAbsent(),
      hidden,
      expect(role("status")).toHaveText(""),
      expect(copyIconSheet).toExist(),
    );
  });

  test("コピーに失敗すると、status に「コピーできませんでした」を出し、ボタンの icon は変えない", () => {
    scene(
      copyResult,
      given(init()),
      click(copyButton),
      Command.resolve(CopyText, Message.FailedCopyText({ shownAt: 1000 })),
      expect(role("status")).toHaveText("コピーできませんでした"),
      expect(copyIconSheet).toExist(),
      hidden,
    );
  });
});
