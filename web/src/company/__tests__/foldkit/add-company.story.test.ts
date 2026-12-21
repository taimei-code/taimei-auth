import { describe, expect, test } from "bun:test";
import { expectNoOutMessage, expectOutMessage, given, message, model, story } from "foldkit/story";

import {
  DIALOG_RESOURCES_RELEASED,
  FIRST_DIALOG_CLOSING,
  FIRST_DIALOG_CLOSING_MESSAGES,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog, isDialogVisible } from "../../../shared/foldkit/ui/dialog-view";
import * as AddCompany from "../../foldkit/add-company";
import { init, Message, type Model, OutMessage, update } from "../../foldkit/add-company";

const VISIT = 1;

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const dialogMessage = (dialog: typeof Dialog.Message.Type) =>
  Message.GotDialogMessage({ message: dialog });

const submitting = (): Model =>
  send(
    init(VISIT),
    Message.ClickedAddCompany(),
    Message.UpdatedName({ value: "新事業所" }),
    Message.SubmittedAddCompanyForm(),
  );

const ADDED = Message.SucceededAddCompany({
  visit: VISIT,
  requestNumber: 1,
  companyName: "新事業所",
});

describe("dialog を閉じた結果の報告", () => {
  test("作成の成功は、dialog が閉じ終わるまで入力を残して報告せず、閉じ終わりに 1 回だけ報告して入力を消す", () => {
    story(
      update,
      given(submitting()),
      message(ADDED),
      expectNoOutMessage(),
      model((closing) => {
        expect(JSON.stringify(closing)).toContain("新事業所");
        expect(isDialogVisible(closing.confirmation.dialog)).toBe(true);
      }),
      ...FIRST_DIALOG_CLOSING,
      expectOutMessage(OutMessage.AddedCompany({ companyName: "新事業所" })),
      model((closed) => {
        expect(JSON.stringify(closed)).not.toContain("新事業所");
        expect(isDialogVisible(closed.confirmation.dialog)).toBe(false);
      }),
      DIALOG_RESOURCES_RELEASED,
      expectNoOutMessage(),
    );
  });

  test("閉じる animation の間に届いた submit は送らない", () => {
    const closing = send(submitting(), ADDED);
    expect(update(closing, Message.SubmittedAddCompanyForm()).commands ?? []).toEqual([]);
  });

  test("送信の途中で dialog の要素が無くなっても、作成の成功を捨てずにその場で報告する", () => {
    const unmounted = send(
      submitting(),
      dialogMessage(Dialog.Message.Unmounted()),
      dialogMessage(Dialog.Message.CompletedReleaseDialogResources()),
    );
    expect(AddCompany.isSubmitting(unmounted)).toBe(true);
    const added = update(unmounted, ADDED);
    expect(added.outMessage).toEqual(OutMessage.AddedCompany({ companyName: "新事業所" }));
    expect(JSON.stringify(added.model)).not.toContain("新事業所");
  });

  test("送信中に dialog の要素が無くなった後に失敗の応答が届いても、次の開くボタンは dialog を開く", () => {
    const failed = send(
      submitting(),
      dialogMessage(Dialog.Message.Unmounted()),
      dialogMessage(Dialog.Message.CompletedReleaseDialogResources()),
      Message.FailedAddCompany({ visit: VISIT, requestNumber: 1, failure: "Unexpected" }),
    );
    expect(isDialogVisible(failed.confirmation.dialog)).toBe(false);
    const reopened = update(failed, Message.ClickedAddCompany());
    expect(reopened.commands?.length).toBeGreaterThan(0);
    expect(reopened.model.confirmation.dialog.isOpen).toBe(true);
  });

  test.each([
    ["Unmounted", Dialog.Message.Unmounted()],
    ["FailedAcquireResources", Dialog.Message.FailedAcquireResources()],
    ["FailedShowDialog", Dialog.Message.FailedShowDialog()],
  ] as const)("閉じる途中の dialog が %s で閉じた状態へ戻ると、そこで報告する", (_name, reset) => {
    const closing = send(submitting(), ADDED);
    const closed = update(closing, dialogMessage(reset));
    expect(closed.outMessage).toEqual(OutMessage.AddedCompany({ companyName: "新事業所" }));
    expect(AddCompany.isSubmitting(closed.model)).toBe(false);
    expect(isDialogVisible(closed.model.confirmation.dialog)).toBe(false);
  });

  test("開いている dialog の要素が無くなると、入力を残さず閉じた状態へ戻る", () => {
    const unmounted = send(
      init(VISIT),
      Message.ClickedAddCompany(),
      Message.UpdatedName({ value: "新事業所" }),
      dialogMessage(Dialog.Message.Unmounted()),
    );
    expect(JSON.stringify(unmounted)).not.toContain("新事業所");
    expect(isDialogVisible(unmounted.confirmation.dialog)).toBe(false);
  });

  test("閉じる途中で開き直すと、前の結果を開く時に報告し、後の閉じ終わりで出し直さない", () => {
    const closing = send(submitting(), ADDED);
    const reopened = update(closing, Message.ClickedAddCompany());
    expect(reopened.outMessage).toEqual(OutMessage.AddedCompany({ companyName: "新事業所" }));
    expect(JSON.stringify(reopened.model)).not.toContain("新事業所");
    expect(reopened.model.confirmation.dialog.isOpen).toBe(true);
  });
});

describe("確認中の dialog の入力", () => {
  const typed = (): Model =>
    send(init(VISIT), Message.ClickedAddCompany(), Message.UpdatedName({ value: "新事業所" }));

  test("閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に送った submit は、作成を送らず状態を変えない", () => {
    const closing = send(typed(), dialogMessage(Dialog.Message.RequestedClose()));
    const submitted = update(closing, Message.SubmittedAddCompanyForm());
    expect(submitted.commands ?? []).toEqual([]);
    expect(submitted.model).toEqual(closing);
  });

  test("dialog の表示に失敗して閉じた状態へ戻ると、入力は残らず、submit は作成を送らない", () => {
    const failedToShow = send(typed(), dialogMessage(Dialog.Message.FailedShowDialog()));
    expect(JSON.stringify(failedToShow)).not.toContain("新事業所");
    expect(update(failedToShow, Message.SubmittedAddCompanyForm()).commands ?? []).toEqual([]);
  });

  test("送信中に dialog の表示に失敗しても、応答を待ち、成功をその場で報告する", () => {
    const added = update(
      send(submitting(), dialogMessage(Dialog.Message.FailedShowDialog())),
      ADDED,
    );
    expect(added.outMessage).toEqual(OutMessage.AddedCompany({ companyName: "新事業所" }));
    expect(JSON.stringify(added.model)).not.toContain("新事業所");
  });

  test("閉じ終わると入力は残らず、開き直すと空の入力で始まる", () => {
    const [painted, ended] = FIRST_DIALOG_CLOSING_MESSAGES;
    const closed = send(
      typed(),
      dialogMessage(Dialog.Message.RequestedClose()),
      dialogMessage(painted),
      dialogMessage(ended),
    );
    expect(JSON.stringify(closed)).not.toContain("新事業所");
    const reopened = send(closed, Message.ClickedAddCompany());
    expect(JSON.stringify(reopened)).not.toContain("新事業所");
  });
});

describe("page を離れる前に送った要求の応答", () => {
  test("要求の番号が同じでも、page を離れる前の要求の失敗は、送信中の form に失敗を出さない", () => {
    const current = submitting();
    expect(
      send(
        current,
        Message.FailedAddCompany({ visit: VISIT - 1, requestNumber: 1, failure: "Unexpected" }),
      ),
    ).toEqual(current);
  });
});
