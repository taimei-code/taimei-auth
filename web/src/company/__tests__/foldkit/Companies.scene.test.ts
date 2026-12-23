import { describe, test } from "bun:test";
import { Option } from "effect";
import {
  all,
  click,
  Command,
  expect,
  expectAll,
  expectOutMessage,
  filter,
  first,
  given,
  last,
  role,
  scene,
  selector,
  text,
  within,
  withViewInputs,
} from "foldkit/scene";

import * as CurrentCompany from "../../../account/foldkit/current-company";
import {
  init,
  LeaveCompany,
  Message,
  type Model,
  OutMessage,
  update,
  view,
} from "../../pages/foldkit/Companies";

const currentOf = (
  current: CurrentCompany.Membership,
  memberships: ReadonlyArray<CurrentCompany.Membership> = [current],
) => CurrentCompany.CompanyMemberships.Current({ current, memberships });

const COMPANY_A = {
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const;

const COMPANY_B = {
  companyId: "company-b",
  companyName: "事業所B",
  orgCode: "PERSONAL",
  role: "ADMIN",
} as const;

const COMPANY_C = {
  companyId: "company-c",
  companyName: "事業所C",
  orgCode: "CORPORATE",
  role: "MEMBER",
} as const;

const currentCompany = CurrentCompany.init(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]));

const companiesView = withViewInputs(view, { currentCompany });

const signedIn = (): Model =>
  update(
    init(1).model,
    Message.CompletedReadSignedInUserId({ visit: 1, maybeUserId: Option.some("user-self") }),
  ).model;

describe("事業所の一覧の画面", () => {
  test("見出し、追加のボタン、所属ごとの行と、現在の事業所の選択中の印を出す", () => {
    scene(
      { update, view: companiesView() },
      given(signedIn()),
      expect(role("heading", { name: "所属事業所" })).toExist(),
      expect(role("button", { name: "事業所を追加" })).toExist(),
      expect(text("事業所A")).toExist(),
      expect(text("事業所B")).toExist(),
      expect(text("選択中")).toExist(),
      expect(text("管理者 ・ 個人事業主")).toExist(),
      expect(role("button", { name: "切替" })).toBeEnabled(),
    );
  });

  test("切り替えの間は、一覧の切替のボタンも押せない", () => {
    scene(
      {
        update,
        view: companiesView({
          currentCompany: {
            ...currentCompany,
            switching: CurrentCompany.Switching.Switching({ companyId: COMPANY_B.companyId }),
          },
        }),
      },
      given(signedIn()),
      expect(role("button", { name: "切替" })).toBeDisabled(),
    );
  });

  test("切り替えの間は、切り替え先の行の「切替」だけに spinner を出す", () => {
    const rowOf = (companyName: string) =>
      filter(all.selector(".rounded-md.border"), { hasText: companyName });
    scene(
      {
        update,
        view: companiesView({
          currentCompany: {
            ...CurrentCompany.init(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B, COMPANY_C])),
            switching: CurrentCompany.Switching.Switching({ companyId: COMPANY_B.companyId }),
          },
        }),
      },
      given(signedIn()),
      expectAll(all.selector(".animate-spin")).toHaveCount(1),
      expect(within(first(rowOf(COMPANY_B.companyName)), selector(".animate-spin"))).toExist(),
      expect(first(rowOf(COMPANY_C.companyName))).toExist(),
      expect(within(first(rowOf(COMPANY_C.companyName)), selector(".animate-spin"))).toBeAbsent(),
    );
  });

  test("事業所の状態を読み直している間は、抜けるのボタンを押せない", () => {
    scene(
      {
        update,
        view: companiesView({
          currentCompany: { ...currentCompany, pendingRefreshCount: 1 },
        }),
      },
      given(signedIn()),
      expectAll(all.role("button", { name: "抜ける" })).toHaveCount(2),
      expect(first(all.role("button", { name: "抜ける" }))).toBeDisabled(),
      expect(last(all.role("button", { name: "抜ける" }))).toBeDisabled(),
    );
  });

  test.each([
    { failure: "Unexpected", shown: "事業所の情報を取得できませんでした。" },
    {
      failure: "TimedOut",
      shown:
        "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    },
  ] as const)("事業所の状態を $failure で取得できなかった時は、行を出さずに、取得できなかった旨を出す", ({
    failure,
    shown,
  }) => {
    scene(
      {
        update,
        view: companiesView({
          currentCompany: CurrentCompany.init(
            CurrentCompany.CompanyMemberships.Unavailable({ failure }),
          ),
        }),
      },
      given(signedIn()),
      expect(text(shown)).toExist(),
      expect(role("button", { name: "事業所を追加" })).toExist(),
      expect(role("button", { name: "抜ける" })).toBeAbsent(),
    );
  });

  test("唯一の OWNER の離脱を止めた行は、委譲のボタンと理由の alert を出す", () => {
    scene(
      { update, view: companiesView() },
      given({ ...signedIn(), maybeSoleOwnerCompanyId: Option.some(COMPANY_A.companyId) }),
      expect(role("button", { name: "オーナーを委譲" })).toExist(),
      expect(role("alert")).toHaveText(
        "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。",
      ),
    );
  });

  test("ログイン中の利用者の id が分かるまでは、抜けるのボタンを押せない", () => {
    scene(
      { update, view: companiesView() },
      given(init(1).model),
      expect(role("button", { name: "抜ける" })).toBeDisabled(),
    );
  });
});

describe("事業所の一覧の操作", () => {
  const onlyCompanyView = withViewInputs(view, {
    currentCompany: CurrentCompany.init(currentOf(COMPANY_A)),
  });

  test("唯一の OWNER が抜けるを押して拒まれると、委譲のボタンと理由を出す", () => {
    scene(
      { update, view: onlyCompanyView() },
      given(signedIn()),
      click(role("button", { name: "抜ける" })),
      Command.resolve(
        LeaveCompany,
        Message.FailedLeaveCompany({
          visit: 1,
          companyId: COMPANY_A.companyId,
          failure: "LastOwner",
        }),
      ),
      expect(role("button", { name: "オーナーを委譲" })).toExist(),
      expect(role("alert")).toHaveText(
        "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。",
      ),
    );
  });

  test("切替を押すと、現在の事業所の切り替えを頼む", () => {
    scene(
      { update, view: companiesView() },
      given(signedIn()),
      click(role("button", { name: "切替" })),
      expectOutMessage(OutMessage.SelectedCompany({ companyId: COMPANY_B.companyId })),
    );
  });
});
