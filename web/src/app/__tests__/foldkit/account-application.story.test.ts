import { describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";
import {
  expect as expectScene,
  given as givenScene,
  role,
  scene,
  tap,
  text,
  within,
} from "foldkit/scene";
import type { Html } from "foldkit/html";
import { Command, given, message, model, story } from "foldkit/story";
import { fromString } from "foldkit/url";

import {
  FocusPageTitle,
  init,
  LeaveToCompanySignup,
  LoadCompanyState,
  Message,
  type Model,
  SignOut,
  update,
  view,
} from "../../account/foldkit/main";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import {
  LoadReleasedFeatures,
  Message as ReleasedFeaturesMessage,
} from "../../../shared/foldkit/released-features";
import { maybePageOf } from "./account-page";
import * as AccountDeletion from "../../../account/foldkit/account-deletion";
import { currentOf, NO_COMPANY } from "../../../account/__tests__/foldkit/company-memberships";
import * as CurrentCompany from "../../../account/foldkit/current-company";
import * as Profile from "../../../account/pages/foldkit/Profile";
import * as Companies from "../../../company/pages/foldkit/Companies";
import * as CompanySettings from "../../../company/pages/foldkit/CompanySettings";
import * as MemberInvitations from "../../../invitation/foldkit/member-invitations";
import * as Members from "../../../membership/pages/foldkit/Members";
import * as Security from "../../../account/pages/foldkit/Security";
import * as MfaEnrollment from "../../../mfa/foldkit/mfa-enrollment";
import * as PasskeySettings from "../../../passkey/foldkit/passkey-settings";
import { pageRequestOf } from "../../../shared/page-request";
import { Animation, Toast } from "@foldkit/ui";

import {
  DIALOG_RESOURCES_RELEASED,
  FIRST_DIALOG_CLOSING,
  FIRST_DIALOG_CLOSING_MESSAGES,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import {
  LeaveAfterAccountDeleted,
  LeaveToReauthentication,
  LeaveToSignIn,
  LoadDocument,
  Message as DocumentNavigationMessage,
  PushUrl,
  ReplaceDocument,
} from "../../foldkit/document-navigation";

const ORIGIN = "https://auth.taimei-code.com";

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;

const urlOf = (href: string) =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const opened = (path = "/account") => init(urlOf(`${ORIGIN}${path}`));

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
  role: "OWNER",
} as const;

const stateWithCurrent = (companyId: string) =>
  currentOf(companyId === COMPANY_A.companyId ? COMPANY_A : COMPANY_B, [COMPANY_A, COMPANY_B]);

const ready = (
  path = "/account",
  state: CurrentCompany.CompanyMemberships = stateWithCurrent(COMPANY_A.companyId),
): Model => update(opened(path).model, Message.SucceededLoadCompanyState({ state })).model;

describe("アカウント管理画面の入口の確認", () => {
  test("開いた直後は status を出し、プロフィールの見出しとログアウトのボタンを出さない", () => {
    scene(
      { update, view },
      givenScene(opened().model),
      expectScene(role("status")).toExist(),
      expectScene(role("heading", { name: "プロフィール" })).toBeAbsent(),
      expectScene(role("button", { name: "ログアウト" })).toBeAbsent(),
    );
  });

  test("開くと公開中の機能と事業状態を 1 回ずつ読み、公開中の機能を読むまでは何も公開していない", () => {
    const opened_ = opened();

    expect([opened_.commands, opened_.model.releasedFeatures]).toMatchObject([
      [{ name: LoadReleasedFeatures.name }, { name: LoadCompanyState.name }],
      NOTHING_RELEASED,
    ]);
  });

  test("Unauthorized なら今の URL を戻り先にしてログイン画面へ移る", () => {
    expect(
      update(opened().model, Message.FailedLoadCompanyState({ failure: "Unauthorized" })).commands,
    ).toMatchObject([{ name: LeaveToSignIn.name }]);
  });

  test("所属が 0 件なら事業所の登録へ移る", () => {
    expect(
      update(
        opened().model,
        Message.SucceededLoadCompanyState({
          state: NO_COMPANY,
        }),
      ).commands,
    ).toMatchObject([{ name: LeaveToCompanySignup.name }]);
  });

  test("通信の失敗では移らずに画面を出す", () => {
    const next = update(
      opened("/account/sessions").model,
      Message.FailedLoadCompanyState({ failure: "Unexpected" }),
    ).model;
    expect(next.entry._tag).toBe("Ready");
    expect(Option.map(maybePageOf(next), (page) => page._tag)).toEqual(Option.some("Sessions"));
  });
});

describe("dialog を開いたまま page が替わる", () => {
  const releasedDialogsAfterLeavingProfile = (profile: Model) =>
    (
      update(profile, Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account/members`) })).commands ??
      []
    )
      .filter(({ name }) => name === Dialog.ReleaseDialogResources.name)
      .map(({ args }) => args);

  test("退会の dialog を開いたまま別の画面へ URL が替わると、その dialog の資源を放す", () => {
    const withDeletionDialogOpen = update(
      ready(),
      Message.GotProfileMessage({
        message: Profile.Message.GotAccountDeletionMessage({
          message: AccountDeletion.Message.ClickedDeleteAccount(),
        }),
      }),
    ).model;

    expect(releasedDialogsAfterLeavingProfile(withDeletionDialogOpen)).toEqual([
      { id: AccountDeletion.init(0).confirmation.dialog.id },
    ]);
  });

  test("dialog を開いていない画面から URL が替わっても、dialog の資源を放す Command を出さない", () => {
    expect(releasedDialogsAfterLeavingProfile(ready())).toEqual([]);
  });
});

describe("dialog を閉じる animation の間に page が替わる", () => {
  const settingsAfter = (messages: ReadonlyArray<Message>): Model =>
    messages.reduce(
      (current, each) => update(current, each).model,
      ready("/account/company-settings"),
    );

  const companyStateRefreshesAfterLeaving = (settings: Model) =>
    (
      update(settings, Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account`) })).commands ?? []
    ).filter(({ name }) => name === CurrentCompany.RefreshCompanyState.name).length;

  test("事業所の削除の報告を出す前に別の画面へ URL が替わると、事業所の状態を読み直す", () => {
    const closingWithDeletionReport = settingsAfter([
      deletionMessage({ _tag: "ClickedDeleteCompany" }),
      deletionMessage({ _tag: "ClickedConfirmDeletion", companyName: COMPANY_A.companyName }),
      deletionMessage({
        _tag: "SucceededDeleteCompany",
        visit: ready("/account/company-settings").pageVisit,
        companyName: COMPANY_A.companyName,
      }),
    ]);

    expect(companyStateRefreshesAfterLeaving(closingWithDeletionReport)).toBe(1);
  });

  test("削除の dialog を開いているだけで URL が替わっても、事業所の状態を読み直さない", () => {
    const withDeletionDialogOpen = settingsAfter([
      deletionMessage({ _tag: "ClickedDeleteCompany" }),
    ]);

    expect(companyStateRefreshesAfterLeaving(withDeletionDialogOpen)).toBe(0);
  });
});

describe("枠の遷移とログアウト", () => {
  test("アカウント管理画面の中の link は履歴に積み、知らない path は document を読み直す", () => {
    const clicked = (href: string) =>
      update(ready(), Message.ClickedLink({ request: { _tag: "Internal", url: urlOf(href) } }))
        .commands;
    expect(clicked(`${ORIGIN}/account/connections`)).toMatchObject([{ name: PushUrl.name }]);
    expect(clicked(`${ORIGIN}/auth/`)).toMatchObject([{ name: LoadDocument.name }]);
  });

  test("ログアウトに成功したら知らせを出さずに / へ document を置き換え、二重の click では 1 回だけ送る", () => {
    const first = update(ready(), Message.ClickedSignOut());
    const second = update(first.model, Message.ClickedSignOut());
    expect(first.commands).toMatchObject([{ name: SignOut.name }]);
    expect(second.commands ?? []).toEqual([]);
    const succeeded = update(first.model, Message.SucceededSignOut());
    expect(succeeded.model.toast.entries).toEqual([]);
    expect(succeeded.commands).toMatchObject([{ name: ReplaceDocument.name, args: { href: "/" } }]);
  });

  test("ログアウトに失敗したら、しばらくしてから再度試すよう知らせ、押し直せる", () => {
    const failed = update(update(ready(), Message.ClickedSignOut()).model, Message.FailedSignOut());
    expect(failed.model.toast.entries.map((entry) => entry.payload.text)).toEqual([
      "ログアウトに失敗しました。しばらくしてから再度お試しください。",
    ]);
    expect(update(failed.model, Message.ClickedSignOut()).commands).toMatchObject([
      { name: SignOut.name },
    ]);
  });
});

describe("アカウント管理画面の知らない path", () => {
  test("/account の下の知らない path は、既定のエラーの文言を出す", () => {
    scene(
      { update, view },
      givenScene(ready("/account/no-such-page")),
      expectScene(text("エラーが発生しました")).toExist(),
    );
  });
});

const currentCompanyMessage = (message: CurrentCompany.Message) =>
  Message.GotCurrentCompanyMessage({ message });

const refreshedWith = (start: Model, state: CurrentCompany.CompanyMemberships): Model =>
  update(
    update(start, currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany())).model,
    currentCompanyMessage(
      CurrentCompany.Message.SucceededRefreshCompanyState({
        refreshNumber: 1,
        state,
        maybeDoneText: Option.none(),
      }),
    ),
  ).model;

const currentCompanyOf = (current: Model) =>
  current.entry._tag === "Ready" ? current.entry.currentCompany : undefined;

describe("現在の事業所の切り替え", () => {
  test("枠で別の事業所を選ぶと切り替えを 1 回だけ送り、成功の後に事業所の状態を読み直す", () => {
    const selected = update(
      ready(),
      currentCompanyMessage(CurrentCompany.Message.SelectedCompany({ companyId: "company-b" })),
    );
    const twice = update(
      selected.model,
      currentCompanyMessage(CurrentCompany.Message.SelectedCompany({ companyId: "company-b" })),
    );
    expect(selected.commands).toMatchObject([{ name: CurrentCompany.SwitchCompany.name }]);
    expect(twice.commands ?? []).toEqual([]);
    expect(
      update(selected.model, currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()))
        .commands,
    ).toMatchObject([{ name: CurrentCompany.RefreshCompanyState.name }]);
  });

  test("読み直しで現在の事業所が変わると公開中の機能を読み直し、変わらなければ読み直さない", () => {
    const refreshedTo = (companyId: string) =>
      update(
        update(ready(), currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()))
          .model,
        currentCompanyMessage(
          CurrentCompany.Message.SucceededRefreshCompanyState({
            refreshNumber: 1,
            state: stateWithCurrent(companyId),
            maybeDoneText: Option.none(),
          }),
        ),
      ).commands ?? [];
    const reloads = (commands: ReadonlyArray<{ readonly name: string }>) =>
      commands.filter((command) => command.name === LoadReleasedFeatures.name).length;

    expect([
      reloads(refreshedTo(COMPANY_B.companyId)),
      reloads(refreshedTo(COMPANY_A.companyId)),
    ]).toEqual([1, 0]);
  });

  test("今の事業所を選んでも切り替えを送らない", () => {
    expect(
      update(
        ready(),
        currentCompanyMessage(CurrentCompany.Message.SelectedCompany({ companyId: "company-a" })),
      ).commands ?? [],
    ).toEqual([]);
  });

  test("読み直しで現在の事業所が変わると、事業所設定の画面を新しい事業所の値で入れ直す", () => {
    const settings = ready("/account/company-settings");
    const refreshed = refreshedWith(settings, stateWithCurrent(COMPANY_B.companyId));
    expect(refreshed.pageVisit).toBe(settings.pageVisit + 1);
    expect(
      Option.map(maybePageOf(refreshed), (page) =>
        page._tag === "CompanySettings" ? page.model.settings : undefined,
      ),
    ).toMatchObject(Option.some({ _tag: "Editing", companyId: COMPANY_B.companyId }));
  });

  test("読み直しで現在の事業所の名前だけが変わっても、事業所設定の page の状態をそのまま保つ。保存の後の読み直しで、開いている削除の dialog と focus を失わない", () => {
    const settings = update(
      ready("/account/company-settings"),
      Message.GotCompanySettingsMessage({
        message: CompanySettings.Message.GotCompanyDeletionMessage({
          message: { _tag: "ClickedDeleteCompany" },
        }),
      }),
    ).model;
    const renamedA = { ...COMPANY_A, companyName: "事業所A2" };
    const refreshed = refreshedWith(settings, currentOf(renamedA, [renamedA, COMPANY_B]));
    expect(refreshed.pageVisit).toBe(settings.pageVisit);
    expect(maybePageOf(refreshed)).toEqual(maybePageOf(settings));
  });

  test("メンバーの画面で URL の戻り先だけが変わると、画面を入れ直して新しい戻り先を招待に使う", () => {
    const withRedirect = ready(
      "/account/members?service_name=taimei&redirect_url=https%3A%2F%2Fexample.com%2Fx",
    );
    const sameUrl = update(
      withRedirect,
      Message.ChangedUrl({
        url: urlOf(
          `${ORIGIN}/account/members?service_name=taimei&redirect_url=https%3A%2F%2Fexample.com%2Fx`,
        ),
      }),
    ).model;
    const withoutRedirect = update(
      sameUrl,
      Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account/members`) }),
    ).model;
    expect(sameUrl.pageVisit).toBe(withRedirect.pageVisit);
    expect(withoutRedirect.pageVisit).toBe(withRedirect.pageVisit + 1);
    expect(
      Option.flatMap(maybePageOf(withoutRedirect), (page) =>
        page._tag === "Members" && page.model.page._tag === "Listing"
          ? Option.map(
              page.model.page.maybeInvitations,
              (invitations) => invitations.redirectSearch,
            )
          : Option.none(),
      ),
    ).toEqual(Option.some({}));
  });

  test("メンバーの画面で現在の事業所が変わると、新しい事業所の一覧を読み、前の事業所の古い一覧の結果を描かない", () => {
    const members = ready("/account/members");
    const switched = update(
      update(members, currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany())).model,
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: 1,
          state: stateWithCurrent(COMPANY_B.companyId),
          maybeDoneText: Option.none(),
        }),
      ),
    );
    expect(switched.model.pageVisit).toBe(members.pageVisit + 1);
    expect(switched.commands).toContainEqual(
      expect.objectContaining({
        name: Members.LoadMembers.name,
        args: expect.objectContaining({ companyId: COMPANY_B.companyId }),
      }),
    );
    const afterStale = update(
      switched.model,
      Message.GotMembersMessage({
        message: Members.Message.SucceededLoadMembers({
          visit: members.pageVisit,
          members: [
            {
              userId: "user-a-mate",
              label: "前の事業所の人",
              email: "a@example.com",
              role: "MEMBER",
            },
          ],
          reload: { _tag: "Opened" },
        }),
      }),
    ).model;
    expect(
      Option.map(maybePageOf(afterStale), (page) =>
        page._tag === "Members" && page.model.page._tag === "Listing"
          ? page.model.page.members._tag
          : undefined,
      ),
    ).toEqual(Option.some("Loading"));
  });

  test("新しい読み直しの成功の後に届いた古い読み直しの成功は、状態を戻さない", () => {
    const second = [
      currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()),
      currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()),
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: 2,
          state: stateWithCurrent(COMPANY_B.companyId),
          maybeDoneText: Option.none(),
        }),
      ),
    ].reduce((current, each) => update(current, each).model, ready());
    const stale = update(
      second,
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: 1,
          state: stateWithCurrent(COMPANY_A.companyId),
          maybeDoneText: Option.none(),
        }),
      ),
    ).model;
    expect(
      Option.map(
        Option.flatMap(Option.fromNullishOr(currentCompanyOf(stale)), (company) =>
          CurrentCompany.maybeCurrentMembership(company.state),
        ),
        (membership) => membership.companyId,
      ),
    ).toEqual(Option.some(COMPANY_B.companyId));
  });

  test("読み直しが失敗すると、再読み込みの案内を出す", () => {
    const failed = update(
      ready(),
      currentCompanyMessage(
        CurrentCompany.Message.FailedRefreshCompanyState({
          refreshNumber: 0,
          failure: "Unexpected",
          actionText: "事業所情報を更新しました",
        }),
      ),
    ).model;
    expect(failed.toast.entries.map((entry) => entry.payload.text)).toEqual([
      "事業所情報を更新しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
    ]);
  });

  test("読み直しが時間切れで終わると、表示の更新が時間切れになった旨と再読み込みの案内を出す", () => {
    const timedOut = update(
      ready(),
      currentCompanyMessage(
        CurrentCompany.Message.FailedRefreshCompanyState({
          refreshNumber: 0,
          failure: "TimedOut",
          actionText: "事業所情報を更新しました",
        }),
      ),
    ).model;
    expect(timedOut.toast.entries.map((entry) => entry.payload.text)).toEqual([
      "事業所情報を更新しましたが、表示の更新が時間切れになりました。ページを再読み込みしてください。",
    ]);
  });
});

describe("現在の事業所の session の切れた操作", () => {
  test("切り替えと読み直しが Unauthorized を受けると、今の URL を戻り先にしてログイン画面へ移る", () => {
    expect(
      update(
        ready(),
        currentCompanyMessage(
          CurrentCompany.Message.FailedSwitchCompany({ failure: "Unauthorized" }),
        ),
      ).commands,
    ).toMatchObject([{ name: LeaveToSignIn.name }]);
    expect(
      update(
        ready(),
        currentCompanyMessage(
          CurrentCompany.Message.FailedRefreshCompanyState({
            refreshNumber: 0,
            failure: "Unauthorized",
            actionText: "x",
          }),
        ),
      ).commands,
    ).toMatchObject([{ name: LeaveToSignIn.name }]);
  });
});

const companySettingsMessage = (message: CompanySettings.Message) =>
  Message.GotCompanySettingsMessage({ message });

type CompanyDeletionMessage = Parameters<
  typeof CompanySettings.Message.GotCompanyDeletionMessage
>[0]["message"];

const deletionMessage = (message: CompanyDeletionMessage) =>
  companySettingsMessage(CompanySettings.Message.GotCompanyDeletionMessage({ message }));

const deletedCompanyA = () => {
  const deleting = [
    deletionMessage({ _tag: "ClickedDeleteCompany" }),
    deletionMessage({ _tag: "ClickedConfirmDeletion", companyName: "事業所A" }),
  ].reduce((current, each) => update(current, each).model, ready("/account/company-settings"));
  const visit = Option.match(maybePageOf(deleting), {
    onNone: () => 0,
    onSome: (page) => (page._tag === "CompanySettings" ? page.model.visit : 0),
  });
  return {
    deleting,
    succeeded: deletionMessage({ _tag: "SucceededDeleteCompany", visit, companyName: "事業所A" }),
  };
};

const modelAfterDeletingCompanyA = (): Model => {
  const { deleting, succeeded } = deletedCompanyA();
  let settled: Model | undefined;
  story(
    update,
    given(deleting),
    message(succeeded),
    Command.expectExact(Animation.WaitForPaint),
    ...FIRST_DIALOG_CLOSING,
    Command.expectHas(PushUrl, CurrentCompany.RefreshCompanyState, Dialog.CloseDialog),
    DIALOG_RESOURCES_RELEASED,
    Command.resolve(PushUrl, DocumentNavigationMessage.CompletedPushUrl()),
    Command.resolve(
      CurrentCompany.RefreshCompanyState,
      CurrentCompany.Message.SucceededRefreshCompanyState({
        refreshNumber: 1,
        state: currentOf(COMPANY_B),
        maybeDoneText: Option.some("「事業所A」を削除しました。"),
      }),
    ),
    Command.resolve(
      LoadReleasedFeatures,
      ReleasedFeaturesMessage.SucceededLoadReleasedFeatures({
        releasedFeatures: NOTHING_RELEASED,
      }),
    ),
    model((next) => {
      settled = next;
      expect(next.toast.entries.map((entry) => entry.payload.text)).toEqual([
        "「事業所A」を削除しました。",
      ]);
    }),
    Toast.test.drainEntry({ entryId: "account-notices-entry-0" }),
  );
  return Option.getOrThrowWith(
    Option.fromNullishOr(settled),
    () => new Error("削除の後の model を取れなかった"),
  );
};

const focusPageTitleCommandsOf = (current: Model, path: string) =>
  (update(current, Message.ChangedUrl({ url: urlOf(`${ORIGIN}${path}`) })).commands ?? []).filter(
    ({ name }) => name === FocusPageTitle.name,
  );

describe("page から頼まれる事業所の操作", () => {
  test("所属が残る事業所の削除の後は、一覧へ移り事業所の状態を読み直す", () => {
    modelAfterDeletingCompanyA();
  });

  test("所属が残る事業所の削除の後に URL が替わって画面が替わると、見出しへの focus を 1 回だけ出し、その後の移動では出さない", () => {
    const afterDeletion = modelAfterDeletingCompanyA();
    const entered = update(
      afterDeletion,
      Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account/companies`) }),
    );
    expect(entered.commands?.filter(({ name }) => name === FocusPageTitle.name)).toHaveLength(1);
    expect(focusPageTitleCommandsOf(entered.model, "/account/members")).toEqual([]);
  });

  test("所属が残る事業所の削除の後に URL が替わらなかった時は、次の別の移動でも見出しへの focus を出さない", () => {
    const afterDeletion = modelAfterDeletingCompanyA();
    const unchanged = update(
      afterDeletion,
      Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account/company-settings`) }),
    );
    expect(unchanged.commands ?? []).toEqual([]);
    expect(focusPageTitleCommandsOf(unchanged.model, "/account/members")).toEqual([]);
  });

  test("事業所の削除の後の読み直しが失敗すると、削除したが表示の更新に失敗した旨を知らせる", () => {
    const { deleting, succeeded } = deletedCompanyA();
    story(
      update,
      given(deleting),
      message(succeeded),
      Command.expectExact(Animation.WaitForPaint),
      ...FIRST_DIALOG_CLOSING,
      DIALOG_RESOURCES_RELEASED,
      Command.resolve(PushUrl, DocumentNavigationMessage.CompletedPushUrl()),
      Command.resolve(
        CurrentCompany.RefreshCompanyState({
          refreshNumber: 1,
          texts: {
            maybeDoneText: Option.some("「事業所A」を削除しました。"),
            actionText: "事業所を削除しました",
          },
        }),
        CurrentCompany.Message.FailedRefreshCompanyState({
          refreshNumber: 1,
          failure: "Unexpected",
          actionText: "事業所を削除しました",
        }),
      ),
      model((next) => {
        expect(next.toast.entries.map((entry) => entry.payload.text)).toEqual([
          "事業所を削除しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
        ]);
      }),
      Toast.test.drainEntry({ entryId: "account-notices-entry-0" }),
    );
  });

  test("一覧の切替を押すと、現在の事業所の切り替えを送る", () => {
    const companies = update(
      ready("/account/companies"),
      Message.GotCompaniesMessage({
        message: Companies.Message.CompletedReadSignedInUserId({
          visit: 1,
          maybeUserId: Option.some("user-self"),
        }),
      }),
    ).model;
    story(
      update,
      given(companies),
      message(
        Message.GotCompaniesMessage({
          message: Companies.Message.ClickedSwitchCompany({ companyId: COMPANY_B.companyId }),
        }),
      ),
      Command.expectExact(CurrentCompany.SwitchCompany),
      Command.resolve(
        CurrentCompany.SwitchCompany,
        CurrentCompany.Message.SucceededSwitchCompany(),
      ),
      Command.expectExact(CurrentCompany.RefreshCompanyState),
      Command.resolve(
        CurrentCompany.RefreshCompanyState,
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: 1,
          state: stateWithCurrent(COMPANY_B.companyId),
          maybeDoneText: Option.none(),
        }),
      ),
      Command.resolve(
        LoadReleasedFeatures,
        ReleasedFeaturesMessage.SucceededLoadReleasedFeatures({
          releasedFeatures: NOTHING_RELEASED,
        }),
      ),
      model((next) => {
        expect(
          next.entry._tag === "Ready" &&
            Option.map(
              CurrentCompany.maybeCurrentMembership(next.entry.currentCompany.state),
              (membership) => membership.companyId,
            ),
        ).toEqual(Option.some(COMPANY_B.companyId));
      }),
    );
  });

  test("切り替えが拒まれると、切り替えられなかった旨を通知する", () => {
    story(
      update,
      given(ready()),
      message(
        currentCompanyMessage(CurrentCompany.Message.FailedSwitchCompany({ failure: "Forbidden" })),
      ),
      model((next) => {
        expect(next.toast.entries.map((entry) => entry.payload.text)).toEqual([
          "事業所を切り替えられませんでした。",
        ]);
      }),
      Toast.test.drainEntry({ entryId: "account-notices-entry-0" }),
    );
  });

  test("切り替えの後の読み直しが失敗すると、切り替えたが表示の更新に失敗した旨を知らせる", () => {
    story(
      update,
      given(ready()),
      message(currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany())),
      Command.resolve(
        CurrentCompany.RefreshCompanyState({
          refreshNumber: 1,
          texts: { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" },
        }),
        CurrentCompany.Message.FailedRefreshCompanyState({
          refreshNumber: 1,
          failure: "Unexpected",
          actionText: "事業所を切り替えました",
        }),
      ),
      model((next) => {
        expect(next.toast.entries.map((entry) => entry.payload.text)).toEqual([
          "事業所を切り替えましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
        ]);
      }),
      Toast.test.drainEntry({ entryId: "account-notices-entry-0" }),
    );
  });

  test("古い読み直しの結果でも、操作の完了は通知する", () => {
    const refreshedTwice = [
      currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()),
      currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()),
    ].reduce((current, each) => update(current, each).model, ready());
    story(
      update,
      given(refreshedTwice),
      message(
        currentCompanyMessage(
          CurrentCompany.Message.SucceededRefreshCompanyState({
            refreshNumber: 1,
            state: stateWithCurrent(COMPANY_A.companyId),
            maybeDoneText: Option.some("「事業所X」を作成し、現在の事業所に切り替えました。"),
          }),
        ),
      ),
      model((next) => {
        expect(next.toast.entries.map((entry) => entry.payload.text)).toEqual([
          "「事業所X」を作成し、現在の事業所に切り替えました。",
        ]);
      }),
      Toast.test.drainEntry({ entryId: "account-notices-entry-0" }),
    );
  });
});

const companiesWithSelf = (memberships: ReadonlyArray<CurrentCompany.Membership>) =>
  update(
    update(
      opened("/account/companies").model,
      Message.SucceededLoadCompanyState({
        state: currentOf(COMPANY_A, memberships),
      }),
    ).model,
    Message.GotCompaniesMessage({
      message: Companies.Message.CompletedReadSignedInUserId({
        visit: 1,
        maybeUserId: Option.some("user-self"),
      }),
    }),
  ).model;

const ANOTHER_PAGE_PATH = "/account/security";

describe("退会した後の遷移", () => {
  test.each([
    {
      label: "プロフィールで退会した",
      path: "/account",
      pageMessage: Message.GotProfileMessage({
        message: Profile.Message.GotAccountDeletionMessage({
          message: AccountDeletion.Message.SucceededDeleteAccount({ visit: 1 }),
        }),
      }),
    },
    {
      label: "最後の所属から抜けた",
      path: "/account/companies",
      pageMessage: Message.GotCompaniesMessage({
        message: Companies.Message.SucceededLeaveLastCompany(),
      }),
    },
    {
      label: "最後の事業所を削除した",
      path: "/account/company-settings",
      pageMessage: deletionMessage({ _tag: "SucceededDeleteLastCompany" }),
    },
  ])("$label 後は、その画面のままでも別の画面へ移った後でも、application が退会の後のログイン画面へ document を置き換える", ({
    path,
    pageMessage,
  }) => {
    for (const shownPath of [path, ANOTHER_PAGE_PATH]) {
      expect(update(ready(shownPath), pageMessage).commands).toMatchObject([
        { name: LeaveAfterAccountDeleted.name },
      ]);
    }
  });
});

describe("事業所から抜けた後の読み直しまで", () => {
  test("離脱が成功してから読み直しが済むまで「抜ける」を押せず、読み直しが失敗すると押せる", () => {
    const leaving = update(
      companiesWithSelf([COMPANY_B, COMPANY_A]),
      Message.GotCompaniesMessage({
        message: Companies.Message.ClickedLeaveCompany({ membership: COMPANY_B }),
      }),
    ).model;
    const left = update(
      leaving,
      Message.GotCompaniesMessage({
        message: Companies.Message.SucceededLeaveCompany({
          visit: 1,
          companyName: COMPANY_B.companyName,
        }),
      }),
    );
    expect(left.commands).toMatchObject([{ name: CurrentCompany.RefreshCompanyState.name }]);
    scene(
      { update, view },
      givenScene(left.model),
      expectScene(role("button", { name: "抜ける" })).toBeDisabled(),
    );
    scene(
      { update, view },
      givenScene(
        update(
          left.model,
          currentCompanyMessage(
            CurrentCompany.Message.FailedRefreshCompanyState({
              refreshNumber: 1,
              failure: "Unexpected",
              actionText: "事業所から抜けました",
            }),
          ),
        ).model,
      ),
      expectScene(role("button", { name: "抜ける" })).toBeEnabled(),
    );
  });

  test("読み直しで抜けた行が消えると、残った行の「抜ける」と「切替」を押せる", () => {
    const companyC = {
      companyId: "company-c",
      companyName: "事業所C",
      orgCode: "PERSONAL",
      role: "ADMIN",
    } as const;
    const left = update(
      update(
        companiesWithSelf([COMPANY_B, COMPANY_A, companyC]),
        Message.GotCompaniesMessage({
          message: Companies.Message.ClickedLeaveCompany({ membership: COMPANY_B }),
        }),
      ).model,
      Message.GotCompaniesMessage({
        message: Companies.Message.SucceededLeaveCompany({
          visit: 1,
          companyName: COMPANY_B.companyName,
        }),
      }),
    ).model;
    const refreshed = update(
      left,
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: 1,
          state: currentOf(COMPANY_A, [COMPANY_A, companyC]),
          maybeDoneText: Option.some(`「${COMPANY_B.companyName}」から抜けました。`),
        }),
      ),
    ).model;
    scene(
      { update, view },
      givenScene(refreshed),
      expectScene(role("button", { name: "抜ける" })).toBeEnabled(),
      expectScene(role("button", { name: "切替" })).toBeEnabled(),
    );
  });
});

describe("事業所を変える操作の応答が、page を離れた後に届く", () => {
  const leaveToProfile = Message.ChangedUrl({ url: urlOf(`${ORIGIN}/account`) });

  const after = (start: Model, messages: ReadonlyArray<Message>): Model =>
    messages.reduce((current, each) => update(current, each).model, start);

  const refreshesIn = (model: Model, next: Message): number =>
    (update(model, next).commands ?? []).filter(
      ({ name }) => name === CurrentCompany.RefreshCompanyState.name,
    ).length;

  test("事業所設定の保存の成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す", () => {
    const settings = ready("/account/company-settings");
    const left = after(settings, [
      companySettingsMessage(CompanySettings.Message.SubmittedCompanyForm()),
      leaveToProfile,
    ]);

    expect(
      refreshesIn(
        left,
        companySettingsMessage(
          CompanySettings.Message.SucceededUpdateCompany({ visit: settings.pageVisit }),
        ),
      ),
    ).toBe(1);
  });

  test("事業所から抜けるの成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す", () => {
    const companies = ready("/account/companies");
    const left = after(companies, [
      Message.GotCompaniesMessage({
        message: Companies.Message.CompletedReadSignedInUserId({
          visit: companies.pageVisit,
          maybeUserId: Option.some("user-self"),
        }),
      }),
      Message.GotCompaniesMessage({
        message: Companies.Message.ClickedLeaveCompany({ membership: COMPANY_B }),
      }),
      leaveToProfile,
    ]);

    expect(
      refreshesIn(
        left,
        Message.GotCompaniesMessage({
          message: Companies.Message.SucceededLeaveCompany({
            visit: companies.pageVisit,
            companyName: COMPANY_B.companyName,
          }),
        }),
      ),
    ).toBe(1);
  });

  test("事業所の削除の失敗が、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない", () => {
    const settings = ready("/account/company-settings");
    const left = after(settings, [
      deletionMessage({ _tag: "ClickedDeleteCompany" }),
      deletionMessage({ _tag: "ClickedConfirmDeletion", companyName: COMPANY_A.companyName }),
      leaveToProfile,
    ]);

    expect(
      refreshesIn(
        left,
        deletionMessage({
          _tag: "FailedDeleteCompany",
          visit: settings.pageVisit,
          failure: "Forbidden",
        }),
      ),
    ).toBe(0);
  });

  test("自分の user id の読み取りが、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない", () => {
    const companies = ready("/account/companies");
    const left = after(companies, [leaveToProfile]);

    expect(
      refreshesIn(
        left,
        Message.GotCompaniesMessage({
          message: Companies.Message.CompletedReadSignedInUserId({
            visit: companies.pageVisit,
            maybeUserId: Option.some("user-self"),
          }),
        }),
      ),
    ).toBe(0);
  });
});

describe("事業所の状態の読み直しで役割だけが変わる", () => {
  const NOT_OWNER_TEXT = "事業所設定の編集はオーナーのみ可能です。";

  const stateOf = (
    current: CurrentCompany.Membership,
    memberships: ReadonlyArray<CurrentCompany.Membership>,
  ): CurrentCompany.CompanyMemberships => currentOf(current, memberships);

  test("事業所設定の page で、現在の事業所が同じまま役割だけが OWNER から ADMIN になる読み直しが届くと、オーナーのみの案内が出て事業所名の入力欄が無くなる", () => {
    const owner = ready("/account/company-settings");
    scene(
      { update, view },
      givenScene(owner),
      expectScene(role("textbox", { name: "事業所名" })).toExist(),
    );

    const demotedA = { ...COMPANY_A, role: "ADMIN" } as const;
    scene(
      { update, view },
      givenScene(refreshedWith(owner, stateOf(demotedA, [demotedA, COMPANY_B]))),
      expectScene(text(NOT_OWNER_TEXT)).toExist(),
      expectScene(role("textbox", { name: "事業所名" })).toBeAbsent(),
    );
  });

  test("メンバーの page で、現在の事業所が同じまま役割だけが ADMIN から MEMBER になる読み直しが届くと、「メンバーを招待」が無くなる", () => {
    const adminB = { ...COMPANY_B, role: "ADMIN" } as const;
    const admin = ready("/account/members", stateOf(adminB, [COMPANY_A, adminB]));
    scene(
      { update, view },
      givenScene(admin),
      expectScene(role("region", { name: "メンバーを招待" })).toExist(),
    );

    const demotedB = { ...COMPANY_B, role: "MEMBER" } as const;
    scene(
      { update, view },
      givenScene(refreshedWith(admin, stateOf(demotedB, [COMPANY_A, demotedB]))),
      expectScene(role("region", { name: "メンバーを招待" })).toBeAbsent(),
    );
  });
});

describe("事業所の設定の送信中の切り替え", () => {
  const saving = () =>
    update(
      ready("/account/company-settings"),
      companySettingsMessage(CompanySettings.Message.SubmittedCompanyForm()),
    ).model;

  test("保存の送信中は枠の select を止め、選ばれても切り替えを送らない", () => {
    scene(
      { update, view },
      givenScene(saving()),
      expectScene(role("combobox", { name: "事業所を切り替え" })).toBeDisabled(),
    );
    expect(
      update(
        saving(),
        currentCompanyMessage(
          CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
        ),
      ).commands ?? [],
    ).toEqual([]);
  });

  test("枠の切り替えが済むまでは、保存と削除のボタンを押せない", () => {
    scene(
      { update, view },
      givenScene(
        update(
          ready("/account/company-settings"),
          currentCompanyMessage(
            CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
          ),
        ).model,
      ),
      expectScene(role("button", { name: "保存" })).toBeDisabled(),
      expectScene(role("button", { name: "削除する" })).toBeDisabled(),
    );
  });

  test("削除の送信中は、枠で選ばれても切り替えを送らない", () => {
    const deleting = [
      deletionMessage({ _tag: "ClickedDeleteCompany" }),
      deletionMessage({ _tag: "ClickedConfirmDeletion", companyName: COMPANY_A.companyName }),
    ].reduce((current, each) => update(current, each).model, ready("/account/company-settings"));
    expect(
      update(
        deleting,
        currentCompanyMessage(
          CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
        ),
      ).commands ?? [],
    ).toEqual([]);
  });

  const SWITCHES = (commands: ReadonlyArray<{ readonly name: string }> | undefined) =>
    (commands ?? []).some((command) => command.name === CurrentCompany.SwitchCompany.name);

  const deleteRefused = (): Model => {
    const deleting = [
      deletionMessage({ _tag: "ClickedDeleteCompany" }),
      deletionMessage({ _tag: "ClickedConfirmDeletion", companyName: COMPANY_A.companyName }),
    ].reduce((current, each) => update(current, each).model, ready("/account/company-settings"));
    return update(
      deleting,
      deletionMessage({
        _tag: "FailedDeleteCompany",
        visit: deleting.pageVisit,
        failure: "Forbidden",
      }),
    ).model;
  };

  test("削除が拒まれて dialog が閉じる animation の間は、枠で選ばれても切り替えを送らず、閉じ切ると送る", () => {
    const closing = deleteRefused();
    expect(SWITCHES(update(closing, selectOther).commands)).toBe(false);
    const closed = [
      deletionMessage({ _tag: "GotDialogMessage", message: DIALOG_PAINTED_CLOSING }),
      deletionMessage({ _tag: "GotDialogMessage", message: DIALOG_ENDED_CLOSING }),
    ].reduce((current, each) => update(current, each).model, closing);
    expect(SWITCHES(update(closed, selectOther).commands)).toBe(true);
  });

  const selectOther = currentCompanyMessage(
    CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
  );

  const RefreshCompanyStateArgs = Schema.Struct({
    refreshNumber: Schema.Int,
    texts: Schema.Struct({ maybeDoneText: Schema.Option(Schema.String) }),
  });

  const savedAndRefreshed = (): Model => {
    const submitting = saving();
    const saved = update(
      submitting,
      companySettingsMessage(
        CompanySettings.Message.SucceededUpdateCompany({ visit: submitting.pageVisit }),
      ),
    );
    const refresh = Schema.decodeUnknownSync(RefreshCompanyStateArgs)(
      (saved.commands ?? []).find(
        (command) => command.name === CurrentCompany.RefreshCompanyState.name,
      )?.args,
    );
    return update(
      saved.model,
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber: refresh.refreshNumber,
          state: stateWithCurrent(COMPANY_A.companyId),
          maybeDoneText: refresh.texts.maybeDoneText,
        }),
      ),
    ).model;
  };

  test("保存の送信中に別の事業所を選んでも、保存の成功が届けば完了を通知する", () => {
    expect(SWITCHES(update(saving(), selectOther).commands)).toBe(false);
    expect(savedAndRefreshed().toast.entries.map((entry) => entry.payload.text)).toContain(
      "事業所情報を更新しました。",
    );
  });

  test("保存の成功が届いた後は、枠の select で別の事業所を選ぶと切り替えを送る", () => {
    expect(SWITCHES(update(savedAndRefreshed(), selectOther).commands)).toBe(true);
  });
});

describe("メンバーの画面の送信中の切り替え", () => {
  const MEMBER = {
    userId: "user-member",
    label: "メンバー太郎",
    email: "member@example.com",
    role: "MEMBER",
  } as const;

  const membersMessage = (message: Members.Message) => Message.GotMembersMessage({ message });

  const invitationsMessage = (message: MemberInvitations.Message) =>
    membersMessage(Members.Message.GotMemberInvitationsMessage({ message }));

  const selectB = currentCompanyMessage(
    CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
  );

  const membersShown = (): Model => {
    const opened = ready("/account/members");
    return [
      membersMessage(
        Members.Message.CompletedReadSelfUserId({
          visit: opened.pageVisit,
          maybeUserId: Option.some("user-owner"),
        }),
      ),
      membersMessage(
        Members.Message.SucceededLoadMembers({
          visit: opened.pageVisit,
          members: [MEMBER],
          reload: { _tag: "Opened" },
        }),
      ),
    ].reduce((current, each) => update(current, each).model, opened);
  };

  const after = (start: Model, messages: ReadonlyArray<Message>): Model =>
    messages.reduce((current, each) => update(current, each).model, start);

  const changingRole = () =>
    after(membersShown(), [
      membersMessage(Members.Message.SelectedRole({ member: MEMBER, value: "ADMIN" })),
    ]);

  test("役割の変更の送信中は枠の select を止め、選ばれても切り替えを送らない", () => {
    scene(
      { update, view },
      givenScene(changingRole()),
      expectScene(role("combobox", { name: "事業所を切り替え" })).toBeDisabled(),
    );
    expect(update(changingRole(), selectB).commands ?? []).toEqual([]);
  });

  test("削除・招待・招待の取り消しの送信中は、枠で選ばれても切り替えを送らない", () => {
    const sending = [
      [
        membersMessage(Members.Message.ClickedRemove({ member: MEMBER })),
        membersMessage(Members.Message.ClickedConfirmRemoval()),
      ],
      [
        invitationsMessage(MemberInvitations.Message.UpdatedEmail({ value: "new@example.com" })),
        invitationsMessage(MemberInvitations.Message.SubmittedInvitation()),
      ],
      [
        invitationsMessage(
          MemberInvitations.Message.ClickedRevoke({ invitationId: "invitation-1" }),
        ),
      ],
    ].map((messages) => after(membersShown(), messages));
    expect(sending.map((model) => update(model, selectB).commands ?? [])).toEqual([[], [], []]);
  });

  test("メンバーの削除が失敗して dialog が閉じる animation の間は、枠で選ばれても切り替えを送らず、閉じ切ると送る", () => {
    const removing = after(membersShown(), [
      membersMessage(Members.Message.ClickedRemove({ member: MEMBER })),
      membersMessage(Members.Message.ClickedConfirmRemoval()),
    ]);
    const closing = update(
      removing,
      membersMessage(
        Members.Message.FailedRemoveMember({ visit: removing.pageVisit, failure: "Forbidden" }),
      ),
    ).model;
    expect(update(closing, selectB).commands ?? []).toEqual([]);
    const closed = after(closing, [
      membersMessage(Members.Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING })),
      membersMessage(Members.Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING })),
    ]);
    expect(update(closed, selectB).commands).toContainEqual(
      expect.objectContaining({ name: CurrentCompany.SwitchCompany.name }),
    );
  });

  test("役割の変更の失敗が届いた後は、枠で選ぶと切り替えを送る", () => {
    const changing = changingRole();
    const failed = after(changing, [
      membersMessage(
        Members.Message.FailedChangeRole({ visit: changing.pageVisit, failure: "Forbidden" }),
      ),
    ]);
    expect(update(failed, selectB).commands).toContainEqual(
      expect.objectContaining({ name: CurrentCompany.SwitchCompany.name }),
    );
  });

  const ROLE_CHANGED_TEXT = "メンバー太郎 の役割を管理者に変更しました。";

  const LoadMembersArgs = Schema.Struct({
    visit: Schema.Int,
    reload: Members.Message.SucceededLoadMembers.fields.reload,
  });

  const roleChangeSucceeded = (model: Model): Model => {
    const changed = update(
      model,
      membersMessage(
        Members.Message.SucceededChangeRole({
          visit: model.pageVisit,
          texts: { doneText: ROLE_CHANGED_TEXT, actionText: "役割を変更しました" },
        }),
      ),
    );
    const reload = Schema.decodeUnknownSync(LoadMembersArgs)(
      (changed.commands ?? []).find((command) => command.name === Members.LoadMembers.name)?.args,
    );
    return update(
      changed.model,
      membersMessage(
        Members.Message.SucceededLoadMembers({
          visit: reload.visit,
          members: [{ ...MEMBER, role: "ADMIN" }],
          reload: reload.reload,
        }),
      ),
    ).model;
  };

  test("役割の変更の送信中に別の事業所を選んでも、変更の成功と一覧の読み直しが届けば完了を通知する", () => {
    const changing = changingRole();
    expect(update(changing, selectB).commands ?? []).toEqual([]);
    expect(
      roleChangeSucceeded(changing).toast.entries.map((entry) => entry.payload.text),
    ).toContain(ROLE_CHANGED_TEXT);
  });

  test("役割の変更の成功と一覧の読み直しが届いた後は、枠で選ぶと切り替えを送る", () => {
    expect(update(roleChangeSucceeded(changingRole()), selectB).commands).toContainEqual(
      expect.objectContaining({ name: CurrentCompany.SwitchCompany.name }),
    );
  });

  test("枠の切り替えが済むまでは、役割の select と削除と招待のボタンを押せない", () => {
    scene(
      { update, view },
      givenScene(
        after(membersShown(), [
          invitationsMessage(MemberInvitations.Message.UpdatedEmail({ value: "new@example.com" })),
          selectB,
        ]),
      ),
      expectScene(role("combobox", { name: "member@example.com の役割" })).toBeDisabled(),
      expectScene(role("button", { name: "削除" })).toBeDisabled(),
      expectScene(role("button", { name: "招待する" })).toBeDisabled(),
    );
  });
});

const SIDEBAR_LINKS: Array<{ name: string; path: string }> = [
  { name: "所属事業所", path: "/account/companies" },
  { name: "メンバー", path: "/account/members" },
  { name: "事業所設定", path: "/account/company-settings" },
  { name: "プロフィール", path: "/account" },
  { name: "セキュリティ", path: "/account/security" },
  { name: "セッション", path: "/account/sessions" },
  { name: "連携アカウント", path: "/account/connections" },
];

const BASE_LINK_CLASSES = [
  "flex",
  "items-center",
  "gap-2",
  "rounded-md",
  "px-3",
  "py-2",
  "text-sm",
  "font-medium",
  "text-muted-foreground",
  "transition-colors",
  "hover:bg-accent",
  "hover:text-accent-foreground",
  "[&_svg]:size-4",
];

const CURRENT_LINK_CLASSES = [
  ...BASE_LINK_CLASSES,
  "bg-accent",
  "font-semibold",
  "text-accent-foreground",
];

type VNode = NonNullable<Html>;

const attributeOf = (vnode: VNode, name: string): string | undefined => {
  const value: unknown = vnode.data?.attrs?.[name] ?? vnode.data?.props?.[name];
  return typeof value === "string" ? value : undefined;
};

const VARIANT = /^(data|aria)-\[([a-z-]+)(?:=([^\]]+))?\]:(.+)$/;

const appliedClasses = (vnode: VNode): string[] =>
  Object.entries(vnode.data?.class ?? {})
    .filter(([, isActive]) => isActive)
    .map(([token]) => token)
    .flatMap((token) => {
      const variant = VARIANT.exec(token);
      if (variant === null) {
        return [token];
      }
      const [, kind, key, expected, utility] = variant;
      const actual = attributeOf(vnode, `${kind}-${key}`);
      const holds = actual !== undefined && (expected === undefined || actual === expected);
      return holds && utility !== undefined ? [utility] : [];
    })
    .sort();

describe("サイドバーの nav", () => {
  test.each(SIDEBAR_LINKS)("$path を開くと、7 つのリンクが aria-label の付いた nav の中にある", ({
    path,
  }) => {
    scene(
      { update, view },
      givenScene(ready(path)),
      expectScene(role("navigation")).toHaveAttr("aria-label"),
      tap(({ html }) => {
        expect(
          Option.getOrUndefined(
            Option.flatMap(role("navigation")(html), (nav) =>
              Option.some(attributeOf(nav, "aria-label") ?? ""),
            ),
          ),
        ).not.toBe("");
      }),
      ...SIDEBAR_LINKS.map((link) =>
        expectScene(within(role("navigation"), role("link", { name: link.name }))).toExist(),
      ),
    );
  });

  test.each(SIDEBAR_LINKS)("$path を開くと、$name のリンクだけが aria-current=page を持つ", ({
    path,
    name,
  }) => {
    scene(
      { update, view },
      givenScene(ready(path)),
      ...SIDEBAR_LINKS.map((link) =>
        link.name === name
          ? expectScene(role("link", { name: link.name })).toHaveAttr("aria-current", "page")
          : expectScene(role("link", { name: link.name })).not.toHaveAttr("aria-current"),
      ),
    );
  });

  test.each(
    SIDEBAR_LINKS,
  )("$path を開くと、表示中と表示中でないリンクに当たる class が今と同じである (表示中は色に加えて太さでも示す)", ({
    path,
    name,
  }) => {
    scene(
      { update, view },
      givenScene(ready(path)),
      tap(({ html }) => {
        for (const link of SIDEBAR_LINKS) {
          const vnode = Option.getOrThrow(role("link", { name: link.name })(html));
          expect(appliedClasses(vnode)).toEqual(
            [...(link.name === name ? CURRENT_LINK_CLASSES : BASE_LINK_CLASSES)].sort(),
          );
        }
      }),
    );
  });
});

describe("セキュリティの画面の再認証", () => {
  const securityModelOf = (model: Model): Security.Model => {
    if (model.entry._tag === "Ready" && model.entry.screen._tag === "Security") {
      return model.entry.screen.model;
    }
    throw new Error("セキュリティの画面が開いていない");
  };

  const enrollmentMessage = (message: MfaEnrollment.Message) =>
    Message.GotSecurityMessage({
      message: Security.Message.GotMfaEnrollmentMessage({ message }),
    });

  test("MFA の登録が再認証を求めると、今の URL を戻り先にして再認証の入口へ移る", () => {
    const opening = update(
      ready("/account/security"),
      enrollmentMessage(MfaEnrollment.Message.ClickedEnable()),
    ).model;
    const enrollment = securityModelOf(opening).enrollment;

    expect(
      update(
        opening,
        enrollmentMessage(
          MfaEnrollment.Message.FailedEnrollMfa({
            ...pageRequestOf(enrollment),
            failure: "ReauthenticationRequired",
          }),
        ),
      ).commands,
    ).toMatchObject([{ name: LeaveToReauthentication.name }]);
  });

  test("パスキーの登録が再認証を求めると、今の URL を戻り先にして再認証の入口へ移る", () => {
    const passkeyMessage = (message: PasskeySettings.Message) =>
      Message.GotSecurityMessage({
        message: Security.Message.GotPasskeySettingsMessage({ message }),
      });
    const registering = update(
      ready("/account/security"),
      passkeyMessage(PasskeySettings.Message.ClickedRegister()),
    ).model;
    const passkeySettings = securityModelOf(registering).passkeySettings;

    expect(
      update(
        registering,
        passkeyMessage(
          PasskeySettings.Message.FailedRegisterPasskey({
            ...pageRequestOf(passkeySettings),
            failure: "ReauthenticationRequired",
          }),
        ),
      ).commands,
    ).toMatchObject([{ name: LeaveToReauthentication.name }]);
  });
});
