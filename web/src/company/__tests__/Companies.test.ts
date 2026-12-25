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
import { CompanyMemberships, type Membership, Switching } from "../../account/current-company";
import { CompaniesPageEvents } from "../../account/page-contracts";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  refused,
  rowWith,
  screenOf,
  SELF,
  SPINNER,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { addedCompany, memberOnWire } from "../../shared/__tests__/wire-rows";
import { Companies } from "../pages/Companies";

const COMPANY_A = membershipOf("OWNER");
const COMPANY_C: Membership = {
  companyId: "company-c",
  companyName: "事業所C",
  orgCode: "CORPORATE",
  role: "MEMBER",
};

const SESSION = "GET /api/auth/get-session";
const leaveOf = ({ companyId }: Membership) =>
  `POST /api/account/companies/${companyId}/members/${SELF.id}/remove`;
const LEAVE_A = leaveOf(COMPANY_A);
const ADD = "POST /api/account/companies/add";
const CANDIDATES = "GET /api/account/companies/company-a/members";
const TRANSFER = "POST /api/account/companies/company-a/transfer-ownership";

const rowOf = ({ companyName }: Membership) => rowWith(Locator.className("py-3"), companyName);
const HEADING = HtmlLocator.role("heading", { name: "所属事業所" });
const OPEN_ADDITION = button("事業所を追加");
const SWITCH = button("切替");
const LEAVE = button("抜ける");
const LEAVE_OF_A = Locator.inside(rowOf(COMPANY_A), LEAVE);
const SWITCH_OF_B = Locator.inside(rowOf(COMPANY_B), SWITCH);
const OPEN_TRANSFER = button("オーナーを委譲");
const TRANSFER_TO_MATE = button("委譲");

const SOLE_OWNER = "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。";
const LEAVE_FAILED = "事業所から抜けられませんでした。";

const updatedCompanyState = (doneText: string, actionText: string) =>
  CompaniesPageEvents.UpdatedCompanyState({
    texts: { maybeDoneText: Option.some(doneText), actionText },
  });

const companiesApi = () =>
  wire({
    [LEAVE_A]: answer({ ok: true, account_deleted: false }),
    [ADD]: answer(addedCompany("新事業所")),
    [CANDIDATES]: answer({ members: [memberOnWire("user-mate", "メイト", "MEMBER")] }),
    [TRANSFER]: answer({ ok: true }),
  });

const openCompanies = ({
  companyMemberships = currentAs("OWNER", COMPANY_B),
  switching = Switching.Idle(),
  focusesTitle = false,
  isCompanyChanging = false,
  api = companiesApi(),
}: Readonly<{
  companyMemberships?: CompanyMemberships;
  switching?: typeof Switching.Type;
  focusesTitle?: boolean;
  isCompanyChanging?: boolean;
  api?: ReturnType<typeof companiesApi>;
}> = {}) =>
  screenOf(
    HtmlPlay.make(Companies.pipe(onAccountPage(api, { isCompanyChanging })), {
      companyMemberships,
      switching,
      focusesTitle,
    }),
    api,
  );

const refusedAsSoleOwner = Effect.gen(function* () {
  const opened = yield* openCompanies();
  opened.api.on(LEAVE_A, refused("LastOwner"));
  yield* opened.ui.focus(LEAVE_OF_A);
  yield* opened.ui.click(LEAVE_OF_A);
  return opened;
});

describe("所属事業所の画面を開く", () => {
  it("見出し、追加の button、所属ごとの行を出し、現在の事業所にだけ選択中の印を付けて切替を出さない", function* () {
    const { ui } = yield* openCompanies();
    yield* ui.sees(HEADING, OPEN_ADDITION);
    yield* ui.expect(rowOf(COMPANY_A)).toHaveText(/事業所A選択中オーナー ・ 法人/);
    yield* ui.expect(rowOf(COMPANY_B)).toHaveText(/事業所B管理者 ・ 個人事業主/);
    yield* ui.misses(
      Locator.inside(rowOf(COMPANY_B), Locator.text("選択中")),
      Locator.inside(rowOf(COMPANY_A), SWITCH),
      OPEN_TRANSFER,
      ALERT,
    );
    yield* ui.enabled(SWITCH_OF_B, LEAVE_OF_A);
    yield* ui.expect(HEADING).toBeFocused(false);
  });

  it("切り替えの後に開く時は、見出しへ focus を移す", function* () {
    const { ui } = yield* openCompanies({ focusesTitle: true });
    yield* ui.expect(HEADING).toBeFocused();
  });

  it("事業所が未選択なら、選択中の印を付けず、すべての行に切替を出す", function* () {
    const { ui } = yield* openCompanies({
      companyMemberships: CompanyMemberships.Unselected({ memberships: [COMPANY_A, COMPANY_B] }),
    });
    yield* ui.expect(SWITCH).toHaveCount(2);
    yield* ui.misses(Locator.text("選択中"));
  });

  it.each([
    ["Unexpected", "事業所の情報を取得できませんでした。"],
    [
      "TimedOut",
      "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    ],
  ] as const)("事業所の状態を %s で取得できなかった時は、行を出さずにその旨を出す", function* ([
    failure,
    shown,
  ]) {
    const { ui } = yield* openCompanies({
      companyMemberships: CompanyMemberships.Unavailable({ failure }),
    });
    yield* ui.sees(Locator.text(shown, { exact: true }), OPEN_ADDITION);
    yield* ui.misses(LEAVE);
  });

  it("ログイン中の利用者が分かるまでは、抜けるを受け付けない", function* () {
    const api = companiesApi();
    const session = api.hold(SESSION);
    const { ui } = yield* openCompanies({ api });
    yield* ui.blocked(LEAVE_OF_A);
    yield* session.answer(Response.json({ session: { id: "session-1" }, user: SELF }));
    yield* ui.enabled(LEAVE_OF_A);
  });
});

describe("事業所の切り替え", () => {
  it("切替を押すと、その事業所への切り替えを頼む", function* () {
    const { ui, emitted } = yield* openCompanies();
    yield* ui.click(SWITCH_OF_B);
    expect(emitted).toEqual([CompaniesPageEvents.SelectedCompany({ companyId: "company-b" })]);
  });

  it("切り替えの間は、切り替え先の行にだけ spinner を出し、切替も抜けるも受け付けない", function* () {
    const { ui } = yield* openCompanies({
      companyMemberships: currentAs("OWNER", COMPANY_B, COMPANY_C),
      switching: Switching.Switching({ companyId: "company-b" }),
      isCompanyChanging: true,
    });
    yield* ui.expect(SPINNER).toHaveCount(1);
    yield* ui.sees(Locator.inside(rowOf(COMPANY_B), SPINNER));
    yield* ui.blocked(Locator.inside(rowOf(COMPANY_C), SWITCH), LEAVE_OF_A);
  });
});

describe("事業所から抜ける", () => {
  it("抜けられたら、抜けた事業所の名前を添えて事業所の状態の読み直しを頼む", function* () {
    const { ui, emitted } = yield* openCompanies();
    yield* ui.click(LEAVE_OF_A);
    yield* ui.enabled(LEAVE_OF_A);
    expect(emitted).toEqual([
      updatedCompanyState("「事業所A」から抜けました。", "事業所から抜けました"),
    ]);
  });

  it("アカウントも消えた時は、離脱の途中のまま何も知らせない", function* () {
    const { ui, api, emitted } = yield* openCompanies();
    api.on(LEAVE_A, answer({ ok: true, account_deleted: true }));
    yield* ui.click(LEAVE_OF_A);
    yield* ui.blocked(LEAVE_OF_A);
    expect(emitted).toEqual([]);
  });

  it("抜ける要求の間は、ほかの事業所の切替と抜けるを受け付けない", function* () {
    const { ui, api } = yield* openCompanies();
    api.hold(LEAVE_A);
    yield* ui.click(LEAVE_OF_A);
    yield* ui.blocked(SWITCH_OF_B, Locator.inside(rowOf(COMPANY_B), LEAVE));
  });

  it("唯一の OWNER が拒まれると、通知せず、その行の「抜ける」を委譲の button に替えて focus を移し、理由を出す", function* () {
    const { ui, emitted } = yield* refusedAsSoleOwner;
    yield* ui.expect(ALERT).toHaveText(SOLE_OWNER);
    yield* ui.expect(Locator.inside(rowOf(COMPANY_A), OPEN_TRANSFER)).toBeFocused();
    yield* ui.misses(LEAVE_OF_A, Locator.inside(rowOf(COMPANY_B), OPEN_TRANSFER));
    yield* ui.sees(Locator.inside(rowOf(COMPANY_B), LEAVE));
    expect(emitted).toEqual([]);
  });

  it("次に別の事業所で抜けるを始めると、前の委譲の button と理由を消す", function* () {
    const { ui, api } = yield* refusedAsSoleOwner;
    api.hold(leaveOf(COMPANY_B));
    yield* ui.click(Locator.inside(rowOf(COMPANY_B), LEAVE));
    yield* ui.misses(ALERT, OPEN_TRANSFER);
  });
});

describeOperation("事業所からの離脱", {
  open: () => openCompanies(),
  start: { button: LEAVE_OF_A },
  request: LEAVE_A,
  failures: [
    ["Forbidden", LEAVE_FAILED],
    ["NotFound", LEAVE_FAILED],
    ["Unexpected", LEAVE_FAILED],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      yield* ui.enabled(LEAVE_OF_A);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("追加と委譲の dialog からの知らせ", () => {
  it("委譲できたら、理由を消して見出しへ focus を移し、相手の名前を添えて読み直しを頼み、dialog が閉じ終わるまで切替を止める", function* () {
    const { ui, api, emitted } = yield* refusedAsSoleOwner;
    yield* ui.click(OPEN_TRANSFER);
    yield* ui.click(TRANSFER_TO_MATE);
    expect(api.countOf(TRANSFER)).toBe(1);
    yield* ui.misses(ALERT, OPEN_TRANSFER);
    yield* ui.expect(HEADING).toBeFocused();
    yield* ui.blocked(SWITCH_OF_B);
    expect(emitted).toEqual([
      updatedCompanyState("メイト にオーナーを委譲しました。", "オーナーを委譲しました"),
    ]);
  });

  it.each([
    [
      "追加できたこと",
      answer(addedCompany("新事業所")),
      updatedCompanyState(
        "「新事業所」を作成し、現在の事業所に切り替えました。",
        "事業所を作成しました",
      ),
    ],
    ["追加の session 切れ", refused("Unauthorized"), SIGN_IN_REQUIRED],
  ])("%sを、作った事業所の名前かログインの依頼にして伝える", function* ([, reply, event]) {
    const { ui, api, emitted } = yield* openCompanies();
    api.on(ADD, reply);
    yield* ui.click(OPEN_ADDITION);
    yield* ui.type(HtmlLocator.label("事業所名"), "新事業所");
    yield* ui.click(button("作成する"));
    expect(emitted).toEqual([event]);
  });

  it("委譲の候補の読み込みが session 切れなら、ログインを頼む", function* () {
    const { ui, api, emitted } = yield* refusedAsSoleOwner;
    api.on(CANDIDATES, refused("Unauthorized"));
    yield* ui.click(OPEN_TRANSFER);
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });
});
