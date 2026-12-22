import { describe, test } from "bun:test";
import {
  click,
  Command,
  expect,
  given,
  label,
  Mount,
  role,
  scene,
  selector,
  text,
  type,
} from "foldkit/scene";

import { FIRST_DIALOG_OPENING_RESOLVERS } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { pageRequestOf } from "../../../shared/page-request";
import { init, Message, type Model, update, view } from "../../foldkit/mfa-disabling";

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const confirming = (): Model => send(init(1), Message.ClickedDisable());

const submitting = (): Model =>
  send(confirming(), Message.UpdatedCode({ value: "123456" }), Message.SubmittedCode());

const opened = (model: Model) =>
  [
    given(model),
    Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
    Command.resolveAll(...FIRST_DIALOG_OPENING_RESOLVERS),
  ] as const;

describe("MFA の無効化の dialog の表示", () => {
  test("題名と説明と確認コードの欄を出し、リカバリーコードへの切り替えで欄を空にして行き来する", () => {
    scene(
      { update, view },
      ...opened(confirming()),
      expect(role("heading", { name: "多要素認証 (MFA) を無効にする" })).toExist(),
      expect(
        text(
          "無効にすると、ログイン時の確認コードの入力が不要になります。本人確認のため、現在の確認コードまたはリカバリーコードを入力してください。",
        ),
      ).toExist(),
      type(label("確認コード"), "123"),
      click(role("button", { name: "リカバリーコードを使う" })),
      expect(label("リカバリーコード")).toHaveValue(""),
      expect(label("確認コード")).toBeAbsent(),
      type(label("リカバリーコード"), "abc"),
      click(role("button", { name: "認証アプリの確認コードを使う" })),
      expect(label("確認コード")).toHaveValue(""),
    );
  });

  test("失敗の理由を欄の下に出し、入力すると消える", () => {
    const current = submitting();
    const failed = send(
      current,
      Message.FailedDisableMfa({ ...pageRequestOf(current), failure: "InvalidCode" }),
    );
    scene(
      { update, view },
      ...opened(failed),
      expect(text("入力されたコードが正しくありません。")).toExist(),
      type(label("確認コード"), "1"),
      expect(text("入力されたコードが正しくありません。")).toBeAbsent(),
    );
  });

  test("無効化を送っている間は、入力と切り替えとキャンセルと無効にすると閉じるを押せない", () => {
    scene(
      { update, view },
      ...opened(submitting()),
      expect(label("確認コード")).toBeDisabled(),
      expect(role("button", { name: "リカバリーコードを使う" })).toBeDisabled(),
      expect(role("button", { name: "キャンセル" })).toBeDisabled(),
      expect(selector('button[type="submit"]')).toBeDisabled(),
      expect(role("button", { name: "閉じる" })).toBeDisabled(),
    );
  });
});
