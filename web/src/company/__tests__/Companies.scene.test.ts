import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { CompanyMemberships, Switching } from "../../account/current-company";
import { CompaniesPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { CompaniesMessage, CompaniesNoDeps, ReadSignedInUserId } from "../pages/Companies";
import { OPEN_ADDITION } from "./add-company-play";
import {
  companiesApi,
  OWNED_COMPANY,
  MANAGED_COMPANY,
  JOINED_COMPANY,
  LEAVE,
  leaveButtonOf,
  leavePathOf,
  MEMBERSHIPS_OF_BOTH,
  refuseLeaveOfSoleOwner,
  rowOf,
  runCompaniesPage,
  settledClick,
  SOLE_OWNER_CANNOT_LEAVE,
  SWITCH,
} from "./companies-play";
import { OPEN_TRANSFER, SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";

const ONLY_A = CompanyMemberships.Current({ current: OWNED_COMPANY, memberships: [OWNED_COMPANY] });

const HEADING = HtmlLocator.role("heading", { name: "所属事業所" });
const ALERT = HtmlLocator.role("alert");
const SPINNER = Locator.className("animate-spin");

type SceneState = Readonly<{
  companyMemberships?: CompanyMemberships;
  switching?: typeof Switching.Type;
  isCompanyChanging?: boolean;
}>;

const opened = ({
  companyMemberships = MEMBERSHIPS_OF_BOTH,
  switching = Switching.Idle(),
  isCompanyChanging = false,
}: SceneState) =>
  Effect.map(
    HtmlScene.make(CompaniesNoDeps, { companyMemberships, switching, focusesTitle: false }),
    (s) => s.shared(PageOperations, { isCompanyChanging, isPageOperating: false }),
  );

type CompaniesScene = Effect.Success<ReturnType<typeof opened>>;

const scene = (state: SceneState, body: (s: CompaniesScene) => void) =>
  runScoped(Effect.map(opened(state), body));

const signedIn = (s: CompaniesScene) =>
  s.resolve(
    ReadSignedInUserId,
    CompaniesMessage.CompletedReadSignedInUserId({ maybeUserId: Option.some(SELF_USER_ID) }),
  );

const switchingToBAmongThree = {
  switching: Switching.Switching({ companyId: MANAGED_COMPANY.companyId }),
  isCompanyChanging: true,
  companyMemberships: CompanyMemberships.Current({
    current: OWNED_COMPANY,
    memberships: [OWNED_COMPANY, MANAGED_COMPANY, JOINED_COMPANY],
  }),
};

describe("事業所の一覧の画面", () => {
  test("見出し、追加のボタン、所属ごとの行と、現在の事業所の選択中の印を出す", async () => {
    await runCompaniesPage(companiesApi(), MEMBERSHIPS_OF_BOTH, ({ play }) =>
      Effect.gen(function* () {
        yield* play.expect(HEADING).toExist();
        yield* play.expect(OPEN_ADDITION).toExist();
        yield* play.expect(rowOf(OWNED_COMPANY)).toHaveText(/事業所A選択中オーナー ・ 法人/);
        yield* play.expect(rowOf(MANAGED_COMPANY)).toHaveText(/事業所B管理者 ・ 個人事業主/);
        yield* play
          .expect(Locator.inside(rowOf(MANAGED_COMPANY), Locator.text("選択中")))
          .toBeAbsent();
        yield* play.expect(Locator.inside(rowOf(OWNED_COMPANY), SWITCH)).toBeAbsent();
        yield* play.expect(SWITCH).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("切り替えの間は、一覧の切替のボタンも押せない", async () => {
    await scene(switchingToBAmongThree, (s) => {
      signedIn(s)
        .expect(Locator.inside(rowOf(JOINED_COMPANY), SWITCH))
        .toHaveAttribute("aria-disabled", "true");
    });
  });

  test("切り替えの間は、切り替え先の行の「切替」だけに spinner を出す", async () => {
    await scene(switchingToBAmongThree, (s) => {
      signedIn(s)
        .expect(SPINNER)
        .toHaveCount(1)
        .expect(Locator.inside(rowOf(MANAGED_COMPANY), SPINNER))
        .toExist()
        .expect(rowOf(JOINED_COMPANY))
        .toExist();
    });
  });

  test("事業所の状態を読み直している間は、抜けるのボタンを押せない", async () => {
    await scene({ isCompanyChanging: true }, (s) => {
      signedIn(s)
        .expect(LEAVE)
        .toHaveCount(2)
        .expect(leaveButtonOf(OWNED_COMPANY))
        .toHaveAttribute("aria-disabled", "true")
        .expect(leaveButtonOf(MANAGED_COMPANY))
        .toHaveAttribute("aria-disabled", "true");
    });
  });

  test.each([
    { failure: "Unexpected", shown: "事業所の情報を取得できませんでした。" },
    {
      failure: "TimedOut",
      shown:
        "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    },
  ] as const)("事業所の状態を $failure で取得できなかった時は、行を出さずに、取得できなかった旨を出す", async ({
    failure,
    shown,
  }) => {
    await runCompaniesPage(
      companiesApi(),
      CompanyMemberships.Unavailable({ failure }),
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(Locator.text(shown, { exact: true })).toExist();
          yield* play.expect(OPEN_ADDITION).toExist();
          yield* play.expect(LEAVE).toBeAbsent();
        }),
    );
  });

  test("事業所が未選択の時は、選択中の印を付けずに、すべての行に切替を出す", async () => {
    await scene(
      {
        companyMemberships: CompanyMemberships.Unselected({
          memberships: [OWNED_COMPANY, MANAGED_COMPANY],
        }),
      },
      (s) => {
        signedIn(s).expect(SWITCH).toHaveCount(2).expect(Locator.text("選択中")).toBeAbsent();
      },
    );
  });

  test("唯一の OWNER の離脱を止めた行は、委譲のボタンと理由の alert を出す", async () => {
    const api = companiesApi();
    refuseLeaveOfSoleOwner(api);
    await runCompaniesPage(api, MEMBERSHIPS_OF_BOTH, (page) =>
      Effect.gen(function* () {
        const { play } = page;
        yield* play.expect(OPEN_TRANSFER).toBeAbsent();
        yield* settledClick(page, leaveButtonOf(OWNED_COMPANY));
        yield* play.expect(Locator.inside(rowOf(OWNED_COMPANY), OPEN_TRANSFER)).toExist();
        yield* play.expect(leaveButtonOf(OWNED_COMPANY)).toBeAbsent();
        yield* play.expect(Locator.inside(rowOf(MANAGED_COMPANY), OPEN_TRANSFER)).toBeAbsent();
        yield* play.expect(leaveButtonOf(MANAGED_COMPANY)).toExist();
        yield* play.expect(ALERT).toHaveText(SOLE_OWNER_CANNOT_LEAVE);
      }),
    );
  });

  test("ログイン中の利用者の id が分かるまでは、抜けるのボタンを押せない", async () => {
    await scene({ companyMemberships: ONLY_A }, (s) => {
      s.expect(LEAVE).toHaveAttribute("aria-disabled", "true");
      signedIn(s).expect(LEAVE).toHaveAttributes(ENABLED);
    });
  });
});

describe("事業所の一覧の操作", () => {
  test("唯一の OWNER が抜けるを押して拒まれると、委譲のボタンと理由を出す", async () => {
    const api = companiesApi();
    refuseLeaveOfSoleOwner(api);
    await runCompaniesPage(api, ONLY_A, (page) =>
      Effect.gen(function* () {
        yield* settledClick(page, LEAVE);
        yield* page.play.expect(OPEN_TRANSFER).toExist();
        yield* page.play.expect(ALERT).toHaveText(SOLE_OWNER_CANNOT_LEAVE);
        expect(api.countOf(leavePathOf(OWNED_COMPANY))).toBe(1);
      }),
    );
  });

  test("切替を押すと、現在の事業所の切り替えを頼む", async () => {
    await scene({}, (s) => {
      signedIn(s)
        .click(SWITCH)
        .emitted(CompaniesPageEvents.SelectedCompany({ companyId: MANAGED_COMPANY.companyId }));
    });
  });
});
