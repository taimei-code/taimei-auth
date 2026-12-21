import { expect, test } from "bun:test";
import { Option } from "effect";

import { type Confirmation, ConfirmationDialog } from "../../foldkit/ui/confirmation-dialog";
import { returnFocusToOpener } from "../../foldkit/ui/focus-after-close";

const phaseOf = (phase: Confirmation<string, string, string, string>["phase"]) => phase;

// @ts-expect-error 閉じている状態は対象を持てない
phaseOf({ _tag: "Closed", target: "対象" });

// @ts-expect-error 確認中の状態は対象なしでは作れない
phaseOf({ _tag: "Confirming", draft: "下書き" });

// @ts-expect-error 送信中の状態は送った中身なしでは作れない
phaseOf({ _tag: "Submitting", target: "対象", draft: "下書き" });

// @ts-expect-error 閉じかけの状態は閉じ切った時の報告の入れ物なしでは作れない
phaseOf({
  _tag: "Closing",
  target: "対象",
  draft: "下書き",
  maybeSubmitted: Option.none(),
  focusAfterClose: returnFocusToOpener,
});

// @ts-expect-error 閉じかけの状態は閉じた後の focus の行き先なしでは作れない
phaseOf({
  _tag: "Closing",
  target: "対象",
  draft: "下書き",
  maybeSubmitted: Option.none(),
  maybeReport: Option.none(),
});

test("初期の確認の dialog は閉じている (対象を持たないことは typecheck で検査する)", () => {
  expect(ConfirmationDialog.init({ id: "dialog" }).phase).toEqual({ _tag: "Closed" });
});
