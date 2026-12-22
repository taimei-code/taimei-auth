import { describe, test } from "bun:test";
import { click, Command, expect, given, Mount, role, scene, text } from "foldkit/scene";

import {
  DIALOG_RESOURCES_RELEASED_RESOLVER,
  FIRST_DIALOG_CLOSING_RESOLVERS,
  pendingDialogTransitionResolvers,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { DeleteAccount, init, Message, update, view } from "../../foldkit/account-deletion";

const VISIT = 1;

describe("退会の確認の dialog", () => {
  test("退会が拒まれた文言は、dialog が閉じ終わってから alert で出す", () => {
    const opened = update(init(VISIT), Message.ClickedDeleteAccount()).model;
    scene(
      { update, view },
      given(opened),
      Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
      Command.resolveAll(...pendingDialogTransitionResolvers(opened.confirmation.dialog)),
      click(role("button", { name: "退会を確定する" })),
      Command.resolve(
        DeleteAccount,
        Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
      ),
      expect(role("alert")).toBeAbsent(),
      Command.resolveAll(...FIRST_DIALOG_CLOSING_RESOLVERS, DIALOG_RESOURCES_RELEASED_RESOLVER),
      Mount.expectEnded(Dialog.AcquireResources),
      expect(role("alert")).toHaveText(
        "所有者として残っている事業所があります。先に委譲または削除してください。",
      ),
    );
  });

  test("退会の欄は取り消せないことを添え、開いた dialog は題と説明とキャンセルを出し、送信中はキャンセルを止める", () => {
    const opened = update(init(VISIT), Message.ClickedDeleteAccount()).model;
    scene(
      { update, view },
      given(opened),
      Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
      Command.resolveAll(...pendingDialogTransitionResolvers(opened.confirmation.dialog)),
      expect(role("heading", { name: "危険な操作" })).toExist(),
      expect(text("すべてのデータが削除され、復元できません。")).toExist(),
      expect(role("dialog", { name: "退会の確認" })).toExist(),
      expect(text("本当にアカウントを削除しますか? この操作は取り消せません。")).toExist(),
      expect(role("button", { name: "キャンセル" })).toBeEnabled(),
      click(role("button", { name: "退会を確定する" })),
      expect(role("button", { name: "キャンセル" })).toBeDisabled(),
      expect(role("button", { name: "退会を確定する" })).toBeDisabled(),
      Command.resolve(
        DeleteAccount,
        Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
      ),
      Command.resolveAll(...FIRST_DIALOG_CLOSING_RESOLVERS, DIALOG_RESOURCES_RELEASED_RESOLVER),
      Mount.expectEnded(Dialog.AcquireResources),
    );
  });
});
