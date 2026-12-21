import { describe, expect, test } from "bun:test";

import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { init, Message, update } from "../../foldkit/account-deletion";

const VISIT = 1;

const CLOSE_REQUESTS = [
  ["キャンセルの操作", Message.ClickedCancelDeletion()],
  [
    "閉じる要求 (Esc と閉じるボタン)",
    Message.GotDialogMessage({ message: Dialog.Message.RequestedClose() }),
  ],
] as const;

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;

describe("退会の確認の dialog", () => {
  test("拒まれた後に dialog を開き直すと、前の拒まれた文言を消す", () => {
    const rejected = update(
      update(
        update(init(VISIT), Message.ClickedDeleteAccount()).model,
        Message.ClickedConfirmDeletion(),
      ).model,
      Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
    ).model;
    expect(rejected.maybeFailureText._tag).toBe("Some");
    expect(update(rejected, Message.ClickedDeleteAccount()).model.maybeFailureText._tag).toBe(
      "None",
    );
  });

  test.each(
    CLOSE_REQUESTS,
  )("%s の後、閉じる animation の間に確定を送っても、退会を送らず状態を変えない", (_name, close) => {
    const closing = update(update(init(VISIT), Message.ClickedDeleteAccount()).model, close).model;
    const confirmed = update(closing, Message.ClickedConfirmDeletion());
    expect(confirmed.commands ?? []).toEqual([]);
    expect(confirmed.model).toEqual(closing);
  });

  test("閉じ終わった後は、開き直さない限り確定を送っても退会を送らない", () => {
    const closed = [
      Message.ClickedDeleteAccount(),
      Message.ClickedCancelDeletion(),
      Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING }),
      Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
    ].reduce((current, each) => update(current, each).model, init(VISIT));
    expect(update(closed, Message.ClickedConfirmDeletion()).commands ?? []).toEqual([]);
  });
});
