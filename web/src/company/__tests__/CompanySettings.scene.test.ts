import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { CompanyMemberships, type Membership } from "../../account/current-company";
import { CompanySettingsPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { ENABLED } from "../../shared/__tests__/enabled";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import {
  CompanySettingsMessage,
  CompanySettingsNoDeps,
  UpdateCompany,
} from "../pages/CompanySettings";
import { MANAGED_COMPANY, OWNED_COMPANY, UPDATE_OF_A } from "./companies-play";
import {
  CORPORATE,
  DELETION_DIALOG,
  NOT_OWNER_TEXT,
  OPEN_DELETION,
  runCompanySettingsPage,
  SAVE,
  SETTINGS_HEADING,
  SETTINGS_NAME_INPUT,
} from "./company-settings-play";

const currentOf = (
  current: Membership,
  memberships: ReadonlyArray<Membership> = [current],
): CompanyMemberships => CompanyMemberships.Current({ current, memberships });

const opened = (companyMemberships: CompanyMemberships) =>
  Effect.map(HtmlScene.make(CompanySettingsNoDeps, { companyMemberships }), (s) =>
    s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
  );

type SettingsScene = Effect.Success<ReturnType<typeof opened>>;

const scene = (companyMemberships: CompanyMemberships, body: (s: SettingsScene) => void) =>
  runScoped(Effect.map(opened(companyMemberships), body));

const DISABLED = "aria-disabled";

describe("事業所の設定の画面", () => {
  test("OWNER には名前と事業形態の form、保存、削除のボタンを出す", async () => {
    await runCompanySettingsPage(({ play }) =>
      Effect.gen(function* () {
        yield* play.expect(SETTINGS_HEADING).toExist();
        yield* play.expect(SETTINGS_NAME_INPUT).toHaveValue(OWNED_COMPANY.companyName);
        yield* play.expect(CORPORATE).toBeChecked();
        yield* play.expect(SAVE).toHaveAttributes(ENABLED);
        yield* play.expect(OPEN_DELETION).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("OWNER でなければ、編集できない旨だけを出す", async () => {
    await scene(currentOf({ ...OWNED_COMPANY, role: "MEMBER" }), (s) => {
      s.expect(Locator.text(NOT_OWNER_TEXT)).toExist().expect(SAVE).toBeAbsent();
    });
  });
});

describe("編集できない時の事業所の設定の画面", () => {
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
      state: CompanyMemberships.Unselected({ memberships: [OWNED_COMPANY] }),
      shown: "事業所を選択してください",
    },
    { state: CompanyMemberships.NoCompany(), shown: NOT_OWNER_TEXT },
  ])("現在の事業所が決まらない時は「$shown」だけを出す", async ({ state, shown }) => {
    await scene(state, (s) => {
      s.expect(Locator.text(shown))
        .toExist()
        .expect(SETTINGS_HEADING)
        .toBeAbsent()
        .expect(SAVE)
        .toBeAbsent()
        .expect(OPEN_DELETION)
        .toBeAbsent();
    });
  });
});

describe("事業所の設定の操作", () => {
  test("保存の送信中は、名前と事業形態の入力と「削除する」を止める", async () => {
    await runCompanySettingsPage(({ play, api }) =>
      Effect.gen(function* () {
        const held = api.hold(UPDATE_OF_A);
        yield* play.click(SAVE);
        yield* arrived;
        yield* play.expect(SETTINGS_NAME_INPUT).toBeDisabled();
        yield* play.expect(CORPORATE).toBeDisabled();
        yield* play.expect(OPEN_DELETION).toHaveAttribute(DISABLED, "true");
        held[0]?.(refused(403, "Forbidden"));
        yield* arrived;
        yield* play.expect(SETTINGS_NAME_INPUT).toHaveAttributes(ENABLED);
        yield* play.expect(OPEN_DELETION).toHaveAttributes(ENABLED);
        expect(play.root.emitted).toEqual([
          CompanySettingsPageEvents.Notified({ tone: "Error", text: "編集する権限がありません。" }),
        ]);
      }),
    );
  });

  test("名前を変えて保存すると更新を送り、成功で事業所の状態の読み直しを頼む", async () => {
    await scene(currentOf(OWNED_COMPANY), (s) => {
      s.type(SETTINGS_NAME_INPUT, "事業所A2")
        .click(SAVE)
        .expectExact(
          UpdateCompany.make({
            companyId: OWNED_COMPANY.companyId,
            name: "事業所A2",
            orgCode: OWNED_COMPANY.orgCode,
          }),
        )
        .expect(SAVE)
        .toHaveAttribute(DISABLED, "true")
        .resolve(UpdateCompany, CompanySettingsMessage.SucceededUpdateCompany())
        .emitted(
          CompanySettingsPageEvents.UpdatedCompanyState({
            texts: {
              maybeDoneText: Option.some("事業所情報を更新しました。"),
              actionText: "事業所情報を更新しました",
            },
          }),
        );
    });
  });
});

describe("事業所の削除の確認の画面", () => {
  const LAST_COMPANY_TEXT =
    "これは最後の所属事業所です。削除するとアカウントも閉じられ、ログアウトされます。";

  test.each([
    { memberships: [OWNED_COMPANY], isLast: true },
    { memberships: [OWNED_COMPANY, MANAGED_COMPANY], isLast: false },
  ])("書きかけの名前でなく今の事業所名を出し、最後の事業所の時だけアカウントも閉じる旨を出す (最後の事業所: $isLast)", async ({
    memberships,
    isLast,
  }) => {
    await runCompanySettingsPage(
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.type(SETTINGS_NAME_INPUT, "書きかけの名前");
          yield* play.click(OPEN_DELETION);
          yield* play.expect(DELETION_DIALOG).toExist();
          yield* play
            .expect(Locator.text("「事業所A」を削除します。この操作は元に戻せません。"))
            .toExist();
          const notice = play.expect(Locator.text(LAST_COMPANY_TEXT));
          yield* isLast ? notice.toExist() : notice.toBeAbsent();
        }),
      currentOf(OWNED_COMPANY, memberships),
    );
  });
});
