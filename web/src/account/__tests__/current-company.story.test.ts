import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { Story } from "effect/ui/testing";

import { staleNoticeOf } from "../../shared/failure-message";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  type CurrentCompanyMessage,
  type CurrentCompanyModel,
  CurrentCompanyMessage as Message,
  CurrentCompanyOutcome,
  init,
  isBusy,
  isRefreshing,
  isSwitching,
  RefreshCompanyState,
  refresh,
  SwitchCompany,
  switchTo,
  update,
} from "../current-company";
import { COMPANY_A, currentOf, unselectedOf } from "./company-memberships";
import { CurrentCompanyHost, CurrentCompanyHostMessage } from "./current-company-host";

const COMPANY_B = { ...COMPANY_A, companyId: "company-b", companyName: "事業所B" } as const;

const COMPANY_C = { ...COMPANY_A, companyId: "company-c", companyName: "事業所C" } as const;

const STATE = currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]);

const STATE_ON_B = currentOf(COMPANY_B, [COMPANY_A, COMPANY_B]);

const TEXTS = { maybeDoneText: Option.none(), actionText: "事業所情報を更新しました" };

const AFTER_SWITCH_TEXTS = { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" };

const afterMessages = (
  company: CurrentCompanyModel,
  ...messages: ReadonlyArray<CurrentCompanyMessage>
): CurrentCompanyModel =>
  messages.reduce((current, message) => update(current, message).company, company);

const succeededRefresh = (refreshNumber: number, state: typeof STATE) =>
  Message.SucceededRefreshCompanyState({ refreshNumber, state, maybeDoneText: Option.none() });

const failedRefresh = (refreshNumber: number) =>
  Message.FailedRefreshCompanyState({
    refreshNumber,
    failure: "Unexpected",
    actionText: TEXTS.actionText,
  });

describe("現在の事業所の切り替えの状態", () => {
  test("切り替えの送信中に別の操作の読み直しが届いても、切り替えの送信が返るまで切り替え中のままにする", () => {
    const switching = switchTo(init(STATE), "company-b");
    const refreshing = refresh(switching.company, TEXTS);
    const refreshed = update(
      refreshing.company,
      succeededRefresh(refreshing.company.refreshNumber, STATE),
    ).company;
    expect(refreshed.switching._tag).toBe("Switching");
    expect(update(refreshed, Message.SucceededSwitchCompany()).company.switching._tag).toBe("Idle");
  });
});

const twoRefreshesRequested = () => refresh(refresh(init(STATE), TEXTS).company, TEXTS).company;

describe("現在の事業所の読み直しの順序", () => {
  test("1 回目の成功の後に 2 回目の失敗が届くと、1 回目の結果を使う", () => {
    const next = afterMessages(
      twoRefreshesRequested(),
      succeededRefresh(1, STATE_ON_B),
      failedRefresh(2),
    );
    expect(next.state).toEqual(STATE_ON_B);
  });

  test("2 回目の成功の後に 1 回目の成功が届いても、2 回目の結果のままにする", () => {
    const next = afterMessages(
      twoRefreshesRequested(),
      succeededRefresh(2, STATE_ON_B),
      succeededRefresh(1, STATE),
    );
    expect(next.state).toEqual(STATE_ON_B);
  });

  test("2 回目の失敗が先に届いても、1 回目の応答が届くまで読み直し中のままにする", () => {
    const afterFailure = afterMessages(twoRefreshesRequested(), failedRefresh(2));
    expect(isRefreshing(afterFailure)).toBe(true);
    const afterSuccess = afterMessages(afterFailure, succeededRefresh(1, STATE_ON_B));
    expect(isRefreshing(afterSuccess)).toBe(false);
    expect(afterSuccess.state).toEqual(STATE_ON_B);
  });
});

describe("現在の事業所の読み直しの失敗", () => {
  test("最新の読み直しの失敗は、通知を application に渡す", () => {
    const next = update(twoRefreshesRequested(), failedRefresh(2));
    expect(next.maybeOutcome).toEqual(
      Option.some(
        CurrentCompanyOutcome.Notified({
          tone: "Error",
          text: staleNoticeOf(TEXTS.actionText, "Unexpected"),
        }),
      ),
    );
  });

  test("最新でない読み直しの失敗は、通知を出さない", () => {
    expect(update(twoRefreshesRequested(), failedRefresh(1)).maybeOutcome).toEqual(Option.none());
  });
});

describe("事業所の選択", () => {
  test("所属に無い id の選択は切り替えを頼まない", () => {
    for (const state of [STATE, unselectedOf([COMPANY_A, COMPANY_B])]) {
      const next = switchTo(init(state), "");
      expect(next.commands).toEqual([]);
      expect(next.company.switching._tag).toBe("Idle");
    }
  });

  test("現在の事業所が決まっていない所属では、所属のどの事業所の選択も切り替えを頼む", () => {
    const next = switchTo(init(unselectedOf([COMPANY_A, COMPANY_B])), COMPANY_A.companyId);
    expect(next.company.switching._tag).toBe("Switching");
    expect(next.commands).toHaveLength(1);
  });
});

const hostProps = { state: STATE, isBlocked: false };

describe("application からの切り替えと読み直し", () => {
  test("application の依頼で切り替えを送ると、送信中は切り替え中になり、切り替えが済むと読み直しを送る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, hostProps);
        s.send(CurrentCompanyHostMessage.RequestedSwitch({ companyId: COMPANY_B.companyId }));
        s.expectExact(SwitchCompany.make({ companyId: COMPANY_B.companyId }));
        expect(isSwitching(s.model.company)).toBe(true);
        expect(isBusy(s.model.company)).toBe(true);
        s.resolve(SwitchCompany, Message.SucceededSwitchCompany());
        expect(isSwitching(s.model.company)).toBe(false);
        s.expectExact(RefreshCompanyState);
        expect(isBusy(s.model.company)).toBe(true);
        s.resolve(RefreshCompanyState, succeededRefresh(1, STATE_ON_B));
        expect(isBusy(s.model.company)).toBe(false);
        expect(s.model.company.state).toEqual(STATE_ON_B);
        expect(s.model.outcomes).toEqual([
          CurrentCompanyOutcome.ChangedCurrentMembership({ maybeDoneText: Option.none() }),
        ]);
      }),
    );
  });

  test("application の依頼で読み直しを送ると、読み直し中は busy になる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, hostProps);
        s.send(CurrentCompanyHostMessage.RequestedRefresh({ texts: TEXTS }));
        s.expectExact(RefreshCompanyState.make({ refreshNumber: 1, texts: TEXTS }));
        expect(isRefreshing(s.model.company)).toBe(true);
        expect(isBusy(s.model.company)).toBe(true);
        expect(isSwitching(s.model.company)).toBe(false);
        s.resolve(RefreshCompanyState, succeededRefresh(1, STATE));
        expect(isBusy(s.model.company)).toBe(false);
        expect(s.model.outcomes).toEqual([
          CurrentCompanyOutcome.RefreshedCompanyState({ maybeDoneText: Option.none() }),
        ]);
      }),
    );
  });

  test("切り替えの失敗は、通知の結果を application に渡す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, hostProps);
        s.send(CurrentCompanyHostMessage.RequestedSwitch({ companyId: COMPANY_B.companyId }));
        s.resolve(SwitchCompany, Message.FailedSwitchCompany({ failure: "Forbidden" }));
        expect(isBusy(s.model.company)).toBe(false);
        expect(s.model.outcomes).toEqual([
          CurrentCompanyOutcome.Notified({
            tone: "Error",
            text: "事業所を切り替えられませんでした。",
          }),
        ]);
      }),
    );
  });

  test("認証が切れた切り替えは、ログインの要求を application に渡す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, hostProps);
        s.send(CurrentCompanyHostMessage.RequestedSwitch({ companyId: COMPANY_B.companyId }));
        s.resolve(SwitchCompany, Message.FailedSwitchCompany({ failure: "Unauthorized" }));
        expect(s.model.outcomes).toEqual([CurrentCompanyOutcome.RequiredSignIn()]);
      }),
    );
  });

  test("切り替えの途中に別の切り替えを受けない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, {
          state: currentOf(COMPANY_A, [COMPANY_A, COMPANY_B, COMPANY_C]),
          isBlocked: false,
        });
        s.send(CurrentCompanyHostMessage.RequestedSwitch({ companyId: COMPANY_B.companyId }));
        s.keepPending(SwitchCompany);
        s.send(CurrentCompanyHostMessage.SelectedCompany({ companyId: COMPANY_C.companyId }));
        s.expectExact(SwitchCompany.make({ companyId: COMPANY_B.companyId }));
        expect(s.model.company.switching).toEqual({
          _tag: "Switching",
          companyId: COMPANY_B.companyId,
        });
        s.resolve(SwitchCompany, Message.FailedSwitchCompany({ failure: "Forbidden" }));
        s.expectNone();
      }),
    );
  });

  test("読み直しの応答が切り替えの後に届いても、古い値で上書きしない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CurrentCompanyHost, hostProps);
        s.send(CurrentCompanyHostMessage.RequestedRefresh({ texts: TEXTS }));
        s.keepPending(RefreshCompanyState);
        s.send(CurrentCompanyHostMessage.RequestedSwitch({ companyId: COMPANY_B.companyId }));
        s.resolve(SwitchCompany, Message.SucceededSwitchCompany());
        s.resolve(
          RefreshCompanyState.make({ refreshNumber: 2, texts: AFTER_SWITCH_TEXTS }),
          succeededRefresh(2, STATE_ON_B),
        );
        expect(s.model.company.state).toEqual(STATE_ON_B);
        s.resolve(
          RefreshCompanyState.make({ refreshNumber: 1, texts: TEXTS }),
          succeededRefresh(1, STATE),
        );
        expect(s.model.company.state).toEqual(STATE_ON_B);
        expect(isBusy(s.model.company)).toBe(false);
      }),
    );
  });
});
