import { describe, test } from "bun:test";
import { Option } from "effect";
import {
  click,
  Command,
  expect,
  expectOutMessage,
  given,
  label,
  Mount,
  role,
  scene,
  text,
  type,
  withViewInputs,
} from "foldkit/scene";

import { pendingDialogTransitionResolvers } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import * as CompanyDeletion from "../../foldkit/company-deletion";
import * as CurrentCompany from "../../../account/foldkit/current-company";
import {
  init,
  Message,
  OutMessage,
  update,
  UpdateCompany,
  view,
} from "../../pages/foldkit/CompanySettings";

const currentOf = (
  current: CurrentCompany.Membership,
  memberships: ReadonlyArray<CurrentCompany.Membership> = [current],
) => CurrentCompany.CompanyMemberships.Current({ current, memberships });

const OWNER = {
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const;

const onlyCompany = CurrentCompany.init(currentOf(OWNER));

const settingsView = withViewInputs(view, { currentCompany: onlyCompany });

describe("事業所の設定の画面", () => {
  test("OWNER には名前と事業形態の form、保存、削除のボタンを出す", () => {
    scene(
      { update, view: settingsView() },
      given(init(1, currentOf(OWNER))),
      expect(role("heading", { name: "事業所設定" })).toExist(),
      expect(label("事業所名")).toHaveValue("事業所A"),
      expect(role("radio", { name: "法人" })).toBeChecked(),
      expect(role("button", { name: "保存" })).toBeEnabled(),
      expect(role("button", { name: "削除する" })).toExist(),
    );
  });

  test("OWNER でなければ、編集できない旨だけを出す", () => {
    scene(
      { update, view: settingsView() },
      given(init(1, currentOf({ ...OWNER, role: "MEMBER" }))),
      expect(text("事業所設定の編集はオーナーのみ可能です。")).toExist(),
      expect(role("button", { name: "保存" })).toBeAbsent(),
    );
  });
});

describe("編集できない時の事業所の設定の画面", () => {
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
      state: CompanyMemberships.Unselected({ memberships: [OWNER] }),
      shown: "事業所を選択してください",
    },
    {
      state: CompanyMemberships.NoCompany(),
      shown: "事業所設定の編集はオーナーのみ可能です。",
    },
  ])("現在の事業所が決まらない時は「$shown」だけを出す", ({ state, shown }) => {
    scene(
      { update, view: withViewInputs(view, { currentCompany: CurrentCompany.init(state) })() },
      given(init(1, state)),
      expect(text(shown)).toExist(),
      expect(role("heading", { name: "事業所設定" })).toBeAbsent(),
      expect(role("button", { name: "保存" })).toBeAbsent(),
      expect(role("button", { name: "削除する" })).toBeAbsent(),
    );
  });
});

describe("事業所の設定の操作", () => {
  test("保存の送信中は、名前と事業形態の入力と「削除する」を止める", () => {
    scene(
      { update, view: settingsView() },
      given(init(1, currentOf(OWNER))),
      click(role("button", { name: "保存" })),
      expect(label("事業所名")).toBeDisabled(),
      expect(role("radio", { name: "法人" })).toBeDisabled(),
      expect(role("button", { name: "削除する" })).toBeDisabled(),
      Command.resolve(
        UpdateCompany,
        Message.FailedUpdateCompany({ visit: 1, failure: "Forbidden" }),
      ),
      expect(label("事業所名")).toBeEnabled(),
      expect(role("button", { name: "削除する" })).toBeEnabled(),
      expectOutMessage(OutMessage.Notified({ tone: "Error", text: "編集する権限がありません。" })),
    );
  });

  test("名前を変えて保存すると更新を送り、成功で事業所の状態の読み直しを頼む", () => {
    scene(
      { update, view: settingsView() },
      given(init(1, currentOf(OWNER))),
      type(label("事業所名"), "事業所A2"),
      click(role("button", { name: "保存" })),
      expect(role("button", { name: "保存" })).toBeDisabled(),
      Command.resolve(UpdateCompany, Message.SucceededUpdateCompany({ visit: 1 })),
      expectOutMessage(
        OutMessage.UpdatedCompanyState({
          texts: {
            maybeDoneText: Option.some("事業所情報を更新しました。"),
            actionText: "事業所情報を更新しました",
          },
        }),
      ),
    );
  });
});

describe("事業所の削除の確認の画面", () => {
  const LAST_COMPANY_TEXT =
    "これは最後の所属事業所です。削除するとアカウントも閉じられ、ログアウトされます。";
  const JOINED = { ...OWNER, companyId: "company-b", companyName: "事業所B" } as const;

  test.each([
    { memberships: [OWNER], isLast: true },
    { memberships: [OWNER, JOINED], isLast: false },
  ])("書きかけの名前でなく今の事業所名を出し、最後の事業所の時だけアカウントも閉じる旨を出す (最後の事業所: $isLast)", ({
    memberships,
    isLast,
  }) => {
    const state = currentOf(OWNER, memberships);
    const opened = [
      Message.UpdatedName({ value: "書きかけの名前" }),
      Message.GotCompanyDeletionMessage({
        message: CompanyDeletion.Message.ClickedDeleteCompany(),
      }),
    ].reduce((current, each) => update(current, each).model, init(1, state));
    if (opened.settings._tag !== "Editing") {
      throw new Error("編集できる画面が開かなかった");
    }
    scene(
      { update, view: withViewInputs(view, { currentCompany: CurrentCompany.init(state) })() },
      given(opened),
      Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
      Command.resolveAll(
        ...pendingDialogTransitionResolvers(opened.settings.deletion.confirmation.dialog),
      ),
      expect(role("dialog", { name: "事業所削除の確認" })).toExist(),
      expect(text("「事業所A」を削除します。この操作は元に戻せません。")).toExist(),
      isLast
        ? expect(text(LAST_COMPANY_TEXT)).toExist()
        : expect(text(LAST_COMPANY_TEXT)).toBeAbsent(),
    );
  });
});
