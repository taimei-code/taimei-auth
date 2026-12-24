import { describe, test } from "bun:test";
import { Option } from "effect";
import {
  all,
  change,
  Command,
  expect,
  expectAll,
  filter,
  first,
  given,
  label,
  Mount,
  role,
  scene,
  selector,
  text,
  within,
  withViewInputs,
} from "foldkit/scene";

import { FIRST_DIALOG_OPENING_RESOLVERS } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import * as CurrentCompany from "../../../account/foldkit/current-company";
import {
  ChangeRole,
  init,
  LoadMembers,
  Message,
  type Model,
  update,
  view,
} from "../../pages/foldkit/Members";

const currentOf = (
  current: CurrentCompany.Membership,
  memberships: ReadonlyArray<CurrentCompany.Membership> = [current],
) => CurrentCompany.CompanyMemberships.Current({ current, memberships });

const NO_COMPANY = CurrentCompany.CompanyMemberships.NoCompany();

const VISIT = 1;

const idleCompany = CurrentCompany.init(NO_COMPANY);

const membersView = withViewInputs(view, { currentCompany: idleCompany });
const SELF = "user-self";

const ME = { userId: SELF, label: "自分", email: "self@example.com", role: "ADMIN" } as const;
const OWNER = {
  userId: "user-owner",
  label: "オーナー",
  email: "owner@example.com",
  role: "OWNER",
} as const;
const MATE = {
  userId: "user-mate",
  label: "仲間",
  email: "mate@example.com",
  role: "MEMBER",
} as const;

const membershipOf = (role: "OWNER" | "ADMIN" | "MEMBER") => ({
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE" as const,
  role,
});

const opened = (role: "OWNER" | "ADMIN" | "MEMBER"): Model =>
  update(
    init(VISIT, currentOf(membershipOf(role)), {}).model,
    Message.CompletedReadSelfUserId({ visit: VISIT, maybeUserId: Option.some(SELF) }),
  ).model;

const rowOf = (email: string) => first(filter(all.role("listitem"), { hasText: email }));

const listed = (role: "OWNER" | "ADMIN" | "MEMBER"): Model =>
  update(
    opened(role),
    Message.SucceededLoadMembers({
      visit: VISIT,
      members: [{ ...ME, role }, OWNER, MATE],
      reload: { _tag: "Opened" },
    }),
  ).model;

describe("メンバーの画面", () => {
  test("読み込み中は見出しと読み込み中の印を出し、一覧の section を出さない", () => {
    scene(
      { update, view: membersView() },
      given(opened("ADMIN")),
      expect(role("heading", { name: "メンバー" })).toExist(),
      expect(role("status")).toExist(),
      expect(role("region", { name: "メンバー一覧" })).toBeAbsent(),
    );
  });

  test("ADMIN には、自分の行に (自分) を出し、OWNER と自分の行に操作を出さず、MEMBER の行に操作と招待の form を出す", () => {
    scene(
      { update, view: membersView() },
      given(listed("ADMIN")),
      expect(text("(自分)")).toExist(),
      expect(label("mate@example.com の役割")).toHaveValue("MEMBER"),
      expect(label("owner@example.com の役割")).toBeAbsent(),
      expect(label("self@example.com の役割")).toBeAbsent(),
      expect(role("option", { name: "オーナー" })).toBeAbsent(),
      expect(role("region", { name: "メンバーを招待" })).toExist(),
    );
  });

  test("MEMBER には、役割の select・削除・招待の form を出さない", () => {
    scene(
      { update, view: membersView() },
      given(listed("MEMBER")),
      expect(text("(自分)")).toExist(),
      expect(role("combobox")).toBeAbsent(),
      expect(role("button", { name: "削除" })).toBeAbsent(),
      expect(role("region", { name: "メンバーを招待" })).toBeAbsent(),
    );
  });

  test("利用者の id が分からない間は、どの行にも操作を出さない", () => {
    scene(
      { update, view: membersView() },
      given(
        update(
          init(VISIT, currentOf(membershipOf("OWNER")), {}).model,
          Message.SucceededLoadMembers({
            visit: VISIT,
            members: [ME, MATE],
            reload: { _tag: "Opened" },
          }),
        ).model,
      ),
      expect(text("仲間")).toExist(),
      expect(label("mate@example.com の役割")).toBeAbsent(),
      expect(role("button", { name: "削除" })).toBeAbsent(),
    );
  });

  test("初回の取得が失敗すると、一覧の section に取得できなかった旨を出す", () => {
    scene(
      { update, view: membersView() },
      given(
        update(
          opened("OWNER"),
          Message.FailedLoadMembers({
            visit: VISIT,
            failure: "Unexpected",
            reload: { _tag: "Opened" },
          }),
        ).model,
      ),
      expect(role("alert")).toHaveText("メンバーの一覧を取得できませんでした。"),
      expect(role("listitem")).toBeAbsent(),
    );
  });

  test("役割を選ぶと変更を送って操作を止め、取り直しの後に新しい役割を出す", () => {
    scene(
      { update, view: membersView() },
      given(listed("OWNER")),
      change(label("mate@example.com の役割"), "ADMIN"),
      expect(label("mate@example.com の役割")).toBeDisabled(),
      expect(role("button", { name: "削除" })).toBeDisabled(),
      Command.resolve(
        ChangeRole,
        Message.SucceededChangeRole({
          visit: VISIT,
          texts: {
            doneText: "仲間 の役割を管理者に変更しました。",
            actionText: "役割を変更しました",
          },
        }),
      ),
      expect(label("mate@example.com の役割")).toBeDisabled(),
      Command.resolve(
        LoadMembers,
        Message.SucceededLoadMembers({
          visit: VISIT,
          members: [{ ...ME, role: "OWNER" }, OWNER, { ...MATE, role: "ADMIN" }],
          reload: {
            _tag: "ChangedRole",
            texts: {
              doneText: "仲間 の役割を管理者に変更しました。",
              actionText: "役割を変更しました",
            },
          },
        }),
      ),
      expect(label("mate@example.com の役割")).toHaveValue("ADMIN"),
      expect(label("mate@example.com の役割")).toBeEnabled(),
    );
  });

  test("役割の変更が拒まれると、行の select に元の役割を出して操作を戻す", () => {
    scene(
      { update, view: membersView() },
      given(listed("OWNER")),
      change(label("mate@example.com の役割"), "ADMIN"),
      Command.resolve(ChangeRole, Message.FailedChangeRole({ visit: VISIT, failure: "Forbidden" })),
      expect(label("mate@example.com の役割")).toHaveValue("MEMBER"),
      expect(label("mate@example.com の役割")).toBeEnabled(),
    );
  });

  test("現在の事業所が無いと、事業所が見つからない旨を出す", () => {
    scene(
      { update, view: membersView() },
      given(init(VISIT, NO_COMPANY, {}).model),
      expect(text("事業所が見つかりません。")).toExist(),
    );
  });
});

describe("現在の事業所が決まらない時のメンバーの画面", () => {
  const { CompanyMemberships } = CurrentCompany;

  test.each([
    {
      state: CompanyMemberships.Unavailable({ failure: "Unexpected" }),
      shown: "事業所の情報を取得できませんでした。",
    },
    {
      state: CompanyMemberships.Unavailable({ failure: "TimedOut" }),
      shown:
        "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    },
    {
      state: CompanyMemberships.Unselected({ memberships: [membershipOf("OWNER")] }),
      shown: "事業所を選択してください",
    },
    { state: NO_COMPANY, shown: "事業所が見つかりません。" },
  ])("「$shown」だけを出し、見出しも招待の form も出さない", ({ state, shown }) => {
    scene(
      { update, view: withViewInputs(view, { currentCompany: CurrentCompany.init(state) })() },
      given(init(VISIT, state, {}).model),
      expect(text(shown)).toExist(),
      expect(role("heading", { name: "メンバー" })).toBeAbsent(),
      expect(role("region", { name: "メンバー一覧" })).toBeAbsent(),
      expect(role("region", { name: "メンバーを招待" })).toBeAbsent(),
    );
  });
});

const spinnerOf = (email: string) => within(rowOf(email), selector(".animate-spin"));

const allSpinners = expectAll(all.selector("li .animate-spin"));

describe("メンバーの一覧の見た目", () => {
  test("見出しの下に説明を出し、操作できない行には役割の名前を文字で出す", () => {
    scene(
      { update, view: membersView() },
      given(listed("ADMIN")),
      expect(text("事業所のメンバー一覧と招待")).toExist(),
      expect(within(rowOf(ME.email), text("管理者"))).toExist(),
      expect(within(rowOf(OWNER.email), selector(".text-xs.font-medium"))).toHaveText("オーナー"),
    );
  });

  test("初回の取得が時間切れで終わると、時間切れと再読み込みの案内を添える", () => {
    scene(
      { update, view: membersView() },
      given(
        update(
          opened("OWNER"),
          Message.FailedLoadMembers({
            visit: VISIT,
            failure: "TimedOut",
            reload: { _tag: "Opened" },
          }),
        ).model,
      ),
      expect(role("alert")).toHaveText(
        "メンバーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
      ),
    );
  });

  test("役割の変更の送信中は、その行にだけ処理中の印を出し、select は元の役割のままにする", () => {
    scene(
      { update, view: membersView() },
      given(listed("OWNER")),
      allSpinners.toHaveCount(0),
      change(label("mate@example.com の役割"), "ADMIN"),
      allSpinners.toHaveCount(1),
      expect(spinnerOf(MATE.email)).toExist(),
      expect(label("mate@example.com の役割")).toHaveValue("MEMBER"),
      Command.resolve(ChangeRole, Message.FailedChangeRole({ visit: VISIT, failure: "Forbidden" })),
      allSpinners.toHaveCount(0),
    );
  });
});

describe("メンバーの削除の確認の画面", () => {
  const removalDialog = role("dialog", { name: "メンバーの削除" });
  const inDialog = (name: string) => within(selector("dialog"), role("button", { name }));

  const asked = update(listed("OWNER"), Message.ClickedRemove({ member: MATE })).model;

  const DIALOG_ACQUIRED = [
    Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
    Command.resolveAll(...FIRST_DIALOG_OPENING_RESOLVERS),
  ] as const;

  test("外す人の名前と、アカウントごと消える場合があることを書く", () => {
    scene(
      { update, view: membersView() },
      given(asked),
      ...DIALOG_ACQUIRED,
      expect(removalDialog).toExist(),
      expect(
        text(
          "仲間 をこの事業所から削除します。このメンバーが他の事業所に所属していない場合、アカウントごと削除されます。",
        ),
      ).toExist(),
      expect(inDialog("キャンセル")).toBeEnabled(),
      expect(inDialog("削除する")).toBeEnabled(),
    );
  });

  test("削除の送信中は、2 つのボタンを止め、外す人の行に処理中の印を出す", () => {
    scene(
      { update, view: membersView() },
      given(update(asked, Message.ClickedConfirmRemoval()).model),
      ...DIALOG_ACQUIRED,
      expect(inDialog("キャンセル")).toBeDisabled(),
      expect(inDialog("削除する")).toBeDisabled(),
      expect(spinnerOf(MATE.email)).toExist(),
      expect(label("mate@example.com の役割")).toBeDisabled(),
    );
  });
});
