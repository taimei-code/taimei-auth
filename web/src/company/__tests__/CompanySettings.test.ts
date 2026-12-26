import { describe, expect } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  COMPANY_B,
  currentAs,
  failed,
  membershipOf,
  onAccountPage,
  SIGN_IN_REQUIRED,
} from "../../account/__tests__/account-page";
import { CompanyMemberships } from "../../account/current-company";
import { CompanySettingsPageEvents } from "../../account/page-contracts";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  answer,
  button,
  it,
  refused,
  screenOf,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { CompanySettings } from "../pages/CompanySettings";

const UPDATE = "POST /api/account/companies/company-a";
const DELETE = "POST /api/account/companies/company-a/delete";

const HEADING = HtmlLocator.role("heading", { name: "事業所設定" });
const NAME = HtmlLocator.label("事業所名");
const CORPORATE = HtmlLocator.label("法人");
const PERSONAL = HtmlLocator.label("個人事業主");
const SAVE = button("保存");
const OPEN_DELETION = button("削除する");
const DIALOG = HtmlLocator.role("dialog", { name: "事業所削除の確認" });
const CONFIRM_DELETION = Locator.inside(DIALOG, OPEN_DELETION);
const NAME_ERROR = Locator.text("事業所名を入力してください。");
const LAST_COMPANY = Locator.text(
  "これは最後の所属事業所です。削除するとアカウントも閉じられ、ログアウトされます。",
);

const NOT_OWNER = "事業所設定の編集はオーナーのみ可能です。";
const UPDATE_FAILED = "更新に失敗しました。";
const UPDATED = CompanySettingsPageEvents.UpdatedCompanyState({
  texts: {
    maybeDoneText: Option.some("事業所情報を更新しました。"),
    actionText: "事業所情報を更新しました",
  },
});

const openSettings = ({
  companyMemberships = currentAs("OWNER", COMPANY_B),
  isCompanyChanging = false,
}: Readonly<{ companyMemberships?: CompanyMemberships; isCompanyChanging?: boolean }> = {}) => {
  const api = wire({
    [UPDATE]: answer({
      company: {
        id: "company-a",
        name: "事業所A",
        org_code: "CORPORATE",
        activation_status: "ACTIVE",
      },
    }),
    [DELETE]: answer({ ok: true, account_deleted: false }),
  });
  return screenOf(
    HtmlPlay.make(CompanySettings.pipe(onAccountPage(api, { isCompanyChanging })), {
      companyMemberships,
    }),
    api,
  );
};

describe("事業所の設定の画面", () => {
  it("OWNER には、今の名前と事業形態の form、保存、削除を出す", function* () {
    const { ui } = yield* openSettings();
    yield* ui.sees(HEADING);
    yield* ui.expect(NAME).toHaveValue("事業所A");
    yield* ui.expect(CORPORATE).toBeChecked();
    yield* ui.enabled(NAME, SAVE, OPEN_DELETION);
  });

  it.each([
    ["ADMIN", currentAs("ADMIN"), NOT_OWNER],
    ["所属が無い利用者", CompanyMemberships.NoCompany(), NOT_OWNER],
    [
      "事業所が未選択の利用者",
      CompanyMemberships.Unselected({ memberships: [membershipOf("OWNER")] }),
      "事業所を選択してください",
    ],
    [
      "取得に失敗した利用者",
      CompanyMemberships.Unavailable({ failure: "Unexpected" }),
      "事業所の情報を取得できませんでした。",
    ],
    [
      "取得が時間切れの利用者",
      CompanyMemberships.Unavailable({ failure: "TimedOut" }),
      "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    ],
  ])("%sには、見出しと理由だけを出して、編集も削除もさせない", function* ([
    ,
    companyMemberships,
    shown,
  ]) {
    const { ui } = yield* openSettings({ companyMemberships });
    yield* ui.sees(HEADING, Locator.text(shown, { exact: true }));
    yield* ui.misses(SAVE, OPEN_DELETION);
  });

  it("変えた名前を前後の空白を除いて選んだ事業形態と一緒に送り、成功で事業所の状態の読み直しを頼む", function* () {
    const { ui, api, emitted } = yield* openSettings();
    yield* ui.type(NAME, "  事業所A2 ");
    yield* ui.click(PERSONAL);
    yield* ui.expect(PERSONAL).toBeChecked();
    yield* ui.click(SAVE);
    expect(api.bodyOf(UPDATE)).toEqual({ name: "事業所A2", org_code: "PERSONAL" });
    expect(emitted).toEqual([UPDATED]);
    yield* ui.enabled(SAVE);
  });

  it("空白だけの名前は送らず、入力を促して欄へ focus を移す", function* () {
    const { ui, api } = yield* openSettings();
    yield* ui.type(NAME, "   ");
    yield* ui.misses(NAME_ERROR);
    yield* ui.click(SAVE);
    yield* ui.sees(NAME_ERROR);
    yield* ui.expect(NAME).toBeFocused();
    expect(api.countOf(UPDATE)).toBe(0);
  });

  it("事業所の切り替えの途中は、保存も削除も受け付けないが、空の名前の入力は促す", function* () {
    const { ui, api } = yield* openSettings({ isCompanyChanging: true });
    yield* ui.blocked(SAVE, OPEN_DELETION);
    yield* ui.submit(NAME);
    expect(api.countOf(UPDATE)).toBe(0);
    yield* ui.type(NAME, "");
    yield* ui.submit(NAME);
    yield* ui.sees(NAME_ERROR);
  });

  it("保存の送信中は、名前と事業形態の入力と削除を受け付けない", function* () {
    const { ui, api } = yield* openSettings();
    api.hold(UPDATE);
    yield* ui.click(SAVE);
    yield* ui.expect(NAME).toBeDisabled();
    yield* ui.expect(CORPORATE).toBeDisabled();
    yield* ui.blocked(OPEN_DELETION);
  });
});

describeOperation("事業所の保存", {
  open: () => openSettings(),
  start: { form: Locator.tag("form"), button: SAVE },
  request: UPDATE,
  failures: [
    ["Forbidden", "編集する権限がありません。"],
    ["NotFound", UPDATE_FAILED],
    ["Unexpected", UPDATE_FAILED],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      yield* ui.enabled(NAME, SAVE);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("事業所の削除の部品", () => {
  it.each([
    ["最後の事業所", currentAs("OWNER"), 1],
    ["ほかにも所属がある事業所", currentAs("OWNER", COMPANY_B), 0],
  ])("%sの確認には、書きかけでない今の名前を出し、最後の時だけアカウントも閉じる旨を出す", function* ([
    ,
    companyMemberships,
    notices,
  ]) {
    const { ui } = yield* openSettings({ companyMemberships });
    yield* ui.type(NAME, "書きかけの名前");
    yield* ui.click(OPEN_DELETION);
    yield* ui.sees(Locator.text("「事業所A」を削除します。この操作は元に戻せません。"));
    yield* ui.expect(LAST_COMPANY).toHaveCount(notices);
  });

  it.each([
    [
      "削除できたこと",
      answer({ ok: true, account_deleted: false }),
      CompanySettingsPageEvents.DeletedCompany({ companyName: "事業所A" }),
    ],
    [
      "削除の失敗の通知",
      refused("Forbidden"),
      failed("この事業所を削除する権限がないか、既に削除されています。"),
    ],
    ["session 切れ", refused("Unauthorized"), SIGN_IN_REQUIRED],
  ])("%sを、そのまま application に伝える", function* ([, reply, event]) {
    const { ui, api, emitted } = yield* openSettings();
    api.on(DELETE, reply);
    yield* ui.click(OPEN_DELETION);
    yield* ui.click(CONFIRM_DELETION);
    expect(emitted).toEqual([event]);
  });
});
