import { describe, expect, test } from "bun:test";

import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { init, Message, type Model, OutMessage, update } from "../../foldkit/company-deletion";

const VISIT = 4;
const COMPANY_NAME = "事業所A";

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const asked = (): Model =>
  send(init({ visit: VISIT, companyId: "company-a" }), Message.ClickedDeleteCompany());

const CONFIRM = Message.ClickedConfirmDeletion({ companyName: COMPANY_NAME });

const CLOSE_REQUESTS = [
  ["キャンセルの操作", Message.ClickedCancelDeletion()],
  [
    "閉じる要求 (Esc と閉じるボタン)",
    Message.GotDialogMessage({ message: Dialog.Message.RequestedClose() }),
  ],
] as const;

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;

const closedFully = (closing: Model) =>
  update(
    send(closing, Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING })),
    Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
  );

describe("事業所の削除の確認の dialog", () => {
  test.each(
    CLOSE_REQUESTS,
  )("%s の後、閉じる animation の間に確定を送っても、削除を送らず状態を変えない", (_name, close) => {
    const closing = send(asked(), close);
    const confirmed = update(closing, CONFIRM);
    expect(confirmed.commands ?? []).toEqual([]);
    expect(confirmed.model).toEqual(closing);
  });

  test("削除できると、dialog が閉じ切ってから 1 回だけ削除した旨を報告する", () => {
    const closing = update(
      send(asked(), CONFIRM),
      Message.SucceededDeleteCompany({ visit: VISIT, companyName: COMPANY_NAME }),
    );
    expect(closing.outMessage).toBeUndefined();
    const closed = closedFully(closing.model);
    expect(closed.outMessage).toEqual(OutMessage.DeletedCompany({ companyName: COMPANY_NAME }));
    expect(
      update(closed.model, Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING })).outMessage,
    ).toBeUndefined();
  });

  test("削除が拒まれると、dialog が閉じ切ってから文言を error で通知する", () => {
    const closing = update(
      send(asked(), CONFIRM),
      Message.FailedDeleteCompany({ visit: VISIT, failure: "Forbidden" }),
    );
    expect(closing.outMessage).toBeUndefined();
    expect(closedFully(closing.model).outMessage).toEqual(
      OutMessage.Notified({
        tone: "Error",
        text: "この事業所を削除する権限がないか、既に削除されています。",
      }),
    );
  });

  test("削除の応答を待つ間と、閉じる animation の間は、閉じる操作と 2 回目の確定を受けず、閉じ切ると押せる", () => {
    const deleting = send(asked(), CONFIRM);
    for (const [, close] of CLOSE_REQUESTS) {
      expect(update(deleting, close).model).toEqual(deleting);
    }
    expect(update(deleting, CONFIRM).commands ?? []).toEqual([]);
    const failedClosing = update(
      deleting,
      Message.FailedDeleteCompany({ visit: VISIT, failure: "Forbidden" }),
    ).model;
    expect(update(failedClosing, Message.ClickedCancelDeletion()).model).toEqual(failedClosing);
    expect(update(failedClosing, Message.ClickedDeleteCompany()).model).toEqual(failedClosing);
    const closed = closedFully(failedClosing).model;
    expect(update(closed, Message.ClickedDeleteCompany()).model).not.toEqual(closed);
  });
});
