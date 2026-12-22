import { describe, test } from "bun:test";
import { DateTime, Option } from "effect";
import {
  click,
  Command,
  expect,
  given,
  Mount,
  role,
  scene,
  selector,
  text,
  within,
  withViewInputs,
} from "foldkit/scene";
import type { HtmlBuilder } from "foldkit/html";

import {
  DIALOG_RESOURCES_RELEASED_RESOLVER,
  FIRST_DIALOG_CLOSING_RESOLVERS,
  FIRST_DIALOG_OPENING_RESOLVERS,
  pendingDialogTransitionResolvers,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import {
  init,
  Message,
  type Model,
  type PasskeyList,
  RegisterPasskey,
  update,
  view,
} from "../../foldkit/passkey-settings";

const part = (list: PasskeyList) => ({ update, view: withViewInputs(view, { list })() });

const PASSKEY = {
  id: "passkey-1",
  createdAt: DateTime.makeUnsafe("2026-03-04T12:00:00.000Z"),
  maybeLastUsedAt: Option.none(),
  providerName: "パスキー",
};

const shown = (
  passkeys: Extract<PasskeyList, { _tag: "Shown" }>["passkeys"],
  registrable: boolean,
): PasskeyList => ({ _tag: "Shown", passkeys, registrable });

const listing = (count: number, registrable: boolean): PasskeyList =>
  shown(
    Array.from({ length: count }, (_, index) => ({ ...PASSKEY, id: `passkey-${index}` })),
    registrable,
  );

const TITLE = role("heading", { name: "パスキー" });
const REGISTER = role("button", { name: "登録する" });
const DELETE_NAME = "パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除";
const DELETE_BUTTON = role("button", { name: DELETE_NAME });
const SECOND_DELETE_NAME = "Second、登録日 2026/07/08、最後に使った日 未使用 のパスキーを削除";
const SECOND_DELETE_BUTTON = role("button", { name: SECOND_DELETE_NAME });
const DELETION_TITLE = role("heading", { name: "パスキーの削除" });
const CANCEL = role("button", { name: "キャンセル" });
const CONFIRM = role("button", { name: "削除する" });
const SPINNER = selector(".animate-spin");

const TWO = shown(
  [
    PASSKEY,
    {
      id: "passkey-2",
      createdAt: DateTime.makeUnsafe("2026-07-08T12:00:00.000Z"),
      maybeLastUsedAt: Option.none(),
      providerName: "Second",
    },
  ],
  true,
);

const idle = init(1);

const registering = update(idle, Message.ClickedRegister()).model;

const confirming = update(idle, Message.ClickedDelete({ passkey: PASSKEY })).model;

const deleting = update(confirming, Message.ClickedConfirmDeletion()).model;

const DIALOG_ACQUIRED = Mount.resolve(
  Dialog.AcquireResources,
  Dialog.Message.SucceededAcquireResources(),
);

const dialogShown = (model: Model) =>
  Command.resolveAll(...pendingDialogTransitionResolvers(model.confirmation.dialog));

describe("パスキーの行", () => {
  test("「パスキー」の見出しと、パスキーでできることの説明を出す", () => {
    scene(
      part(listing(0, true)),
      given(idle),
      expect(TITLE).toHaveAttr("id", "passkey-title"),
      expect(text("指紋・顔認証・PIN でログインできます")).toExist(),
    );
  });

  test("一覧を読む間は何も描かない", () => {
    const { view: partView } = part({ _tag: "Loading" });
    scene(
      { update, view: (model: Model, h: HtmlBuilder<Message>) => h.div([], [partView(model, h)]) },
      given(idle),
      expect(TITLE).toBeAbsent(),
      expect(selector("li")).toBeAbsent(),
      expect(role("button")).toBeAbsent(),
    );
  });

  test("登録できる 0 本の時は、無いことと「登録する」を出す", () => {
    scene(
      part(listing(0, true)),
      given(idle),
      expect(text("登録したパスキーはありません")).toExist(),
      expect(REGISTER).toExist(),
    );
  });

  test("登録できれば「登録する」を出し、押すと確認コードを求めずに登録を始める", () => {
    scene(
      part(listing(1, true)),
      given(idle),
      expect(REGISTER).toBeEnabled(),
      expect(within(REGISTER, SPINNER)).toBeAbsent(),
      click(REGISTER),
      Command.expectHas(RegisterPasskey),
      expect(role("textbox", { name: "確認コード" })).toBeAbsent(),
      expect(DELETION_TITLE).toBeAbsent(),
      Command.resolve(
        RegisterPasskey,
        Message.CancelledRegisterPasskey({ visit: 1, requestNumber: 1 }),
      ),
    );
  });

  test("一覧の各項目に登録日と最後に使った日を出し、使っていないパスキーは最後に使った日を「未使用」と出す", () => {
    scene(
      part(
        shown(
          [
            {
              ...PASSKEY,
              maybeLastUsedAt: Option.some(DateTime.makeUnsafe("2026-05-06T12:00:00.000Z")),
            },
            {
              ...PASSKEY,
              id: "passkey-unused",
              createdAt: DateTime.makeUnsafe("2026-07-08T12:00:00.000Z"),
            },
          ],
          true,
        ),
      ),
      given(idle),
      expect(text("登録日 2026/03/04")).toExist(),
      expect(text("最後に使った日 2026/05/06")).toExist(),
      expect(text("登録日 2026/07/08")).toExist(),
      expect(text("最後に使った日 未使用")).toExist(),
    );
  });

  const LIMIT_NOTICE =
    "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。";

  test("10 本ある時は「登録する」を押せず、理由と削除を促す文言を出して「登録する」の説明に結ぶ", () => {
    scene(
      part(listing(10, true)),
      given(idle),
      expect(REGISTER).toBeDisabled(),
      expect(REGISTER).toHaveAccessibleDescription(LIMIT_NOTICE),
      expect(text(LIMIT_NOTICE)).toExist(),
    );
  });

  test("9 本の時は「登録する」を押せ、上限の文言を出さない", () => {
    scene(
      part(listing(9, true)),
      given(idle),
      expect(REGISTER).toBeEnabled(),
      expect(text(LIMIT_NOTICE)).toBeAbsent(),
    );
  });

  test("10 本あっても、登録できない時は「登録する」も上限の文言も出さない", () => {
    scene(
      part(listing(10, false)),
      given(idle),
      expect(REGISTER).toBeAbsent(),
      expect(text(LIMIT_NOTICE)).toBeAbsent(),
    );
  });

  test("一覧を読めない時は、パスキーの行に取得できなかった旨を alert で出す", () => {
    scene(
      part({ _tag: "Failed", failure: "Unexpected" }),
      given(idle),
      expect(TITLE).toExist(),
      expect(role("alert")).toHaveText("パスキーの一覧を取得できませんでした。"),
      expect(REGISTER).toBeAbsent(),
    );
  });

  test("一覧の読み出しが時間切れで終わった時は、パスキーの行に時間切れで取得できなかった旨を alert で出す", () => {
    scene(
      part({ _tag: "Failed", failure: "TimedOut" }),
      given(idle),
      expect(role("alert")).toHaveText(
        "パスキーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
      ),
    );
  });

  test("登録の応答を待つ間は、「登録する」を送信中の表示にして押せなくし、どの項目の「削除」も押せない", () => {
    scene(
      part(TWO),
      given(idle),
      expect(DELETE_BUTTON).toBeEnabled(),
      expect(SECOND_DELETE_BUTTON).toBeEnabled(),
    );
    scene(
      part(TWO),
      given(registering),
      expect(REGISTER).toBeDisabled(),
      expect(within(REGISTER, SPINNER)).toExist(),
      expect(DELETE_BUTTON).toBeDisabled(),
      expect(SECOND_DELETE_BUTTON).toBeDisabled(),
    );
  });
});

describe("パスキーの削除", () => {
  test("登録できない時も、各項目に登録日と最後に使った日を名前に含む「削除」を出す", () => {
    scene(
      part(listing(1, false)),
      given(idle),
      expect(DELETE_BUTTON).toExist(),
      expect(REGISTER).toBeAbsent(),
    );
  });

  test("提供元の名前がある項目の「削除」は、名前に提供元を含む", () => {
    scene(
      part(shown([{ ...PASSKEY, providerName: "Google パスワードマネージャー" }], false)),
      given(idle),
      expect(text("Google パスワードマネージャー")).toExist(),
      expect(
        role("button", {
          name: "Google パスワードマネージャー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除",
        }),
      ).toExist(),
    );
  });

  test("「削除」を押すと、提供元と登録日と最後に使った日で対象を示す確認の dialog を出す", () => {
    scene(
      part(listing(1, false)),
      given(idle),
      click(DELETE_BUTTON),
      DIALOG_ACQUIRED,
      Command.resolveAll(
        [Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()],
        ...FIRST_DIALOG_OPENING_RESOLVERS,
        ...FIRST_DIALOG_OPENING_RESOLVERS,
      ),
      expect(DELETION_TITLE).toExist(),
      expect(
        text(
          "パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除します。削除すると、このパスキーではログインできなくなります。",
        ),
      ).toExist(),
      expect(CANCEL).toBeEnabled(),
      expect(CONFIRM).toBeEnabled(),
      expect(within(CONFIRM, SPINNER)).toBeAbsent(),
    );
  });

  test("削除の応答を待つ間は、「削除する」を送信中の表示にして押せなくし、「キャンセル」と「登録する」とどの項目の「削除」も押せない", () => {
    scene(
      part(TWO),
      given(deleting),
      DIALOG_ACQUIRED,
      dialogShown(deleting),
      expect(CONFIRM).toBeDisabled(),
      expect(within(CONFIRM, SPINNER)).toExist(),
      expect(CANCEL).toBeDisabled(),
      expect(REGISTER).toBeDisabled(),
      expect(within(REGISTER, SPINNER)).toBeAbsent(),
      expect(DELETE_BUTTON).toBeDisabled(),
      expect(SECOND_DELETE_BUTTON).toBeDisabled(),
    );
  });

  test("確認の dialog を出している間に一覧を読めなくなっても、dialog は出たままで閉じられる", () => {
    scene(
      part({ _tag: "Failed", failure: "Unexpected" }),
      given(confirming),
      DIALOG_ACQUIRED,
      dialogShown(confirming),
      expect(DELETION_TITLE).toExist(),
      click(CANCEL),
      Command.resolveAll(...FIRST_DIALOG_CLOSING_RESOLVERS, DIALOG_RESOURCES_RELEASED_RESOLVER),
      expect(DELETION_TITLE).toBeAbsent(),
      Mount.expectEnded(Dialog.AcquireResources),
    );
  });

  test("確認の dialog が出ている間に登録が始まると、応答を待つ間は dialog の「キャンセル」を押せない", () => {
    const registeringBehind = update(confirming, Message.ClickedRegister()).model;
    scene(
      part(listing(1, true)),
      given(registeringBehind),
      DIALOG_ACQUIRED,
      dialogShown(registeringBehind),
      expect(DELETION_TITLE).toExist(),
      expect(CANCEL).toBeDisabled(),
    );
  });
});
