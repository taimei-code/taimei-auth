import { describe, test } from "bun:test";
import {
  all,
  click,
  Command,
  expect,
  expectOutMessage,
  given,
  label,
  nth,
  role,
  scene,
  selector,
  text,
  type,
  within,
  withViewInputs,
} from "foldkit/scene";

import {
  CreateInvitation,
  FocusInvitationEmail,
  init,
  Message,
  type Model,
  OutMessage,
  update,
  view,
} from "../../foldkit/member-invitations";

const VISIT = 1;

const FIRST = {
  id: "invitation-1",
  email: "first@example.com",
  role: "MEMBER",
  expiresAtText: "2026/11/10 9:00:00",
} as const;
const SECOND = {
  ...FIRST,
  id: "invitation-2",
  email: "second@example.com",
  role: "ADMIN",
} as const;

const invitationsView = (isCompanyChanging = false) =>
  withViewInputs(view, { isCompanyChanging })();

const opened = (): Model =>
  init({
    visit: VISIT,
    companyId: "company-a",
    assignableRoles: ["MEMBER", "ADMIN"],
    redirectSearch: {},
  }).model;

const listed = (invitations: ReadonlyArray<typeof FIRST | typeof SECOND>): Model =>
  update(
    opened(),
    Message.SucceededLoadInvitations({
      visit: VISIT,
      listNumber: 0,
      invitations,
      reload: { _tag: "Opened" },
    }),
  ).model;

const rowAt = (index: number) => nth(all.selector(".border-dashed"), index);

const send = role("button", { name: "招待する" });
const revoke = role("button", { name: "取消" });
const pendingRegion = role("region", { name: "招待中" });
const spinner = selector(".animate-spin");

describe("招待の form と招待中の一覧の画面", () => {
  test("招待の form と、役割と期限を添えた招待中の一覧を出す", () => {
    scene(
      { update, view: invitationsView() },
      given(listed([FIRST, SECOND])),
      expect(role("region", { name: "メンバーを招待" })).toExist(),
      expect(label("メールアドレス")).toHaveValue(""),
      expect(label("役割")).toHaveValue("MEMBER"),
      expect(role("option", { name: "オーナー" })).toBeAbsent(),
      expect(send).toBeEnabled(),
      expect(pendingRegion).toExist(),
      expect(text("first@example.com")).toExist(),
      expect(text("メンバー / 期限 2026/11/10 9:00:00")).toExist(),
      expect(text("管理者 / 期限 2026/11/10 9:00:00")).toExist(),
    );
  });

  test("招待中の一覧の欄は、読み込み中と、招待が 1 件も無い時は出さない", () => {
    for (const model of [opened(), listed([])]) {
      scene(
        { update, view: invitationsView() },
        given(model),
        expect(pendingRegion).toBeAbsent(),
        expect(role("alert")).toBeAbsent(),
        expect(role("status")).toBeAbsent(),
      );
    }
  });

  test.each([
    ["Unexpected", "招待中の一覧を取得できませんでした。"],
    [
      "TimedOut",
      "招待中の一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    ],
  ] as const)("招待中の一覧の取得が %s で失敗すると、取得できなかった旨を出す", (failure, shown) => {
    scene(
      { update, view: invitationsView() },
      given(
        update(
          opened(),
          Message.FailedLoadInvitations({
            visit: VISIT,
            listNumber: 0,
            failure,
            reload: { _tag: "Opened" },
          }),
        ).model,
      ),
      expect(role("alert")).toHaveText(shown),
      expect(pendingRegion).toBeAbsent(),
    );
  });

  test.each([
    ["", "メールアドレスを入力してください。"],
    ["mail", "メールアドレスの形式が正しくありません。"],
  ])("メールアドレスが「%s」のまま送ると、送らずに欄の下に誤りを出す", (email, shown) => {
    scene(
      { update, view: invitationsView() },
      given(listed([])),
      type(label("メールアドレス"), email),
      click(send),
      Command.expectExact(FocusInvitationEmail()),
      Command.resolve(FocusInvitationEmail, Message.CompletedFocusField()),
      expect(text(shown)).toExist(),
    );
  });
});

describe("招待の送信中と取り消し中の画面", () => {
  test("送信中は、メールアドレスと役割の入力と「招待する」を止め、失敗すると入力を残して戻す", () => {
    scene(
      { update, view: invitationsView() },
      given(listed([FIRST])),
      type(label("メールアドレス"), "new@example.com"),
      click(send),
      expect(label("メールアドレス")).toBeDisabled(),
      expect(label("役割")).toBeDisabled(),
      expect(send).toBeDisabled(),
      expect(revoke).toBeEnabled(),
      Command.resolve(
        CreateInvitation,
        Message.FailedCreateInvitation({ visit: VISIT, failure: "Forbidden" }),
      ),
      expect(label("メールアドレス")).toBeEnabled(),
      expect(label("メールアドレス")).toHaveValue("new@example.com"),
      expect(label("役割")).toBeEnabled(),
      expect(send).toBeEnabled(),
      expectOutMessage(OutMessage.Notified({ tone: "Error", text: "招待する権限がありません。" })),
    );
  });

  test("取り消し中は、取り消している招待だけに読み込み中の印を出し、ほかの招待の「取消」も止める", () => {
    scene(
      { update, view: invitationsView() },
      given(
        update(listed([FIRST, SECOND]), Message.ClickedRevoke({ invitationId: SECOND.id })).model,
      ),
      expect(within(rowAt(0), spinner)).toBeAbsent(),
      expect(within(rowAt(1), spinner)).toExist(),
      expect(within(rowAt(0), revoke)).toBeDisabled(),
      expect(within(rowAt(1), revoke)).toBeDisabled(),
      expect(send).toBeEnabled(),
    );
  });

  test("事業所の切り替えの途中は、「招待する」と「取消」を押せない", () => {
    scene(
      { update, view: invitationsView(true) },
      given(listed([FIRST])),
      expect(send).toBeDisabled(),
      expect(revoke).toBeDisabled(),
      expect(label("メールアドレス")).toBeEnabled(),
    );
  });
});
