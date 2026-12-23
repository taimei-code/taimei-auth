import { describe, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { type CompanyMemberships, CurrentCompanyMessage } from "../../account/current-company";
import { AccountRoute } from "../account/route";
import { COMPANY_A, COMPANY_B, currentOf } from "../../account/__tests__/company-memberships";
import { runAccountAppAt, stateWithCurrent } from "./account-app-play";
import {
  companySummaryOf,
  DRAFT_BUTTON,
  DRAFTED_TEXT,
  STAND_IN_PAGE_LABELS,
} from "./account-stand-in-pages";

const switcher = HtmlLocator.label("事業所を切り替え");
const drafted = Locator.text(DRAFTED_TEXT);
const pageOf = (label: string) => HtmlLocator.role("region", { name: label });

const refreshingTo = (state: CompanyMemberships) => ({
  answers: {
    refreshCompanyState: (refreshNumber: number) =>
      Effect.succeed(
        CurrentCompanyMessage.SucceededRefreshCompanyState({
          refreshNumber,
          state,
          maybeDoneText: Option.none(),
        }),
      ),
  },
});

const expectDraftAfterRefresh = (
  path: string,
  label: string,
  state: CompanyMemberships,
  keepsDraft: boolean,
) =>
  runAccountAppAt(
    path,
    ({ play }) =>
      Effect.gen(function* () {
        yield* play.click(HtmlLocator.role("button", { name: DRAFT_BUTTON }));
        yield* play.expect(drafted).toExist();
        yield* play.change(switcher, COMPANY_B.companyId);
        yield* play.expect(switcher).toHaveAttributes(ENABLED);
        yield* play.expect(pageOf(label)).toHaveText(new RegExp(`^${companySummaryOf(state)}`));
        yield* keepsDraft ? play.expect(drafted).toExist() : play.expect(drafted).toBeAbsent();
      }),
    refreshingTo(state),
  );

const ADMIN_OF_A = { ...COMPANY_A, role: "ADMIN" } as const;

const ADMIN_ON_A = currentOf(ADMIN_OF_A, [ADMIN_OF_A, COMPANY_B]);

describe("事業所が変わった時の page の作り直し", () => {
  test("読み直しで現在の事業所が変わると、事業所設定とメンバーの page は init から作り直され、新しい事業所の値を受け取る", async () => {
    await expectDraftAfterRefresh(
      "/account/company-settings",
      STAND_IN_PAGE_LABELS.CompanySettings,
      stateWithCurrent(COMPANY_B),
      false,
    );
    await expectDraftAfterRefresh(
      "/account/members",
      STAND_IN_PAGE_LABELS.Members,
      stateWithCurrent(COMPANY_B),
      false,
    );
  });

  test("読み直しで現在の事業所が同じまま役割だけが変わっても、事業所設定とメンバーの page は作り直される", async () => {
    await expectDraftAfterRefresh(
      "/account/company-settings",
      STAND_IN_PAGE_LABELS.CompanySettings,
      ADMIN_ON_A,
      false,
    );
    await expectDraftAfterRefresh(
      "/account/members",
      STAND_IN_PAGE_LABELS.Members,
      ADMIN_ON_A,
      false,
    );
  });

  test("読み直しで現在の事業所が変わっても、プロフィールと所属事業所の page は作り直さずに新しい事業所の値を受け取る", async () => {
    await expectDraftAfterRefresh(
      "/account",
      STAND_IN_PAGE_LABELS.Profile,
      stateWithCurrent(COMPANY_B),
      true,
    );
    await expectDraftAfterRefresh(
      "/account/companies",
      STAND_IN_PAGE_LABELS.Companies,
      stateWithCurrent(COMPANY_B),
      true,
    );
  });

  test("メンバーの画面は、戻り先の query だけが違う URL へ移ると作り直され、新しい戻り先を受け取る", async () => {
    await runAccountAppAt("/account/members", ({ play, router }) =>
      Effect.gen(function* () {
        yield* play.click(HtmlLocator.role("button", { name: DRAFT_BUTTON }));
        yield* play.expect(drafted).toExist();
        yield* router.navigate(
          AccountRoute.Members.href({
            search: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
          }),
        );
        yield* play
          .expect(pageOf(STAND_IN_PAGE_LABELS.Members))
          .toHaveText(/戻り先 https:\/\/app\.taimei-code\.com\//);
        yield* play.expect(drafted).toBeAbsent();
      }),
    );
  });
});
