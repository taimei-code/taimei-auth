import { describe, test } from "bun:test";
import { Deferred, Effect, Layer, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  CurrentCompany,
  CurrentCompanyEvents,
  CurrentCompanyMessage,
  init,
  RefreshCompanyState,
  SwitchCompany,
  Switching,
} from "../current-company";
import { COMPANY_A, currentOf, unselectedOf } from "./company-memberships";
import { CurrentCompanyHost } from "./current-company-host";

const COMPANY_B = {
  companyId: "company-b",
  companyName: "事業所B",
  orgCode: "PERSONAL",
  role: "MEMBER",
} as const;

const switcher = HtmlLocator.label("事業所を切り替え");

const viewOf = (company: ReturnType<typeof init>, isBlocked = false) =>
  HtmlScene.make(CurrentCompany, { company, isBlocked });

const selectingFlow = (state: ReturnType<typeof currentOf>) =>
  Effect.gen(function* () {
    const switchResult = yield* Deferred.make<CurrentCompanyMessage>();
    const refreshResult = yield* Deferred.make<CurrentCompanyMessage>();
    const Host = CurrentCompanyHost.pipe(
      Component.provide(
        Layer.mergeAll(
          SwitchCompany.toLayer(() => Deferred.await(switchResult)),
          RefreshCompanyState.toLayer(() => Deferred.await(refreshResult)),
        ),
      ),
    );
    const play = yield* HtmlPlay.make(Host, { state, isBlocked: false });
    return { play, switchResult, refreshResult };
  });

const SWITCHED_STATE = currentOf(COMPANY_B, [COMPANY_A, COMPANY_B]);

const switchedAndRefreshed = ({
  play,
  switchResult,
  refreshResult,
}: Effect.Success<ReturnType<typeof selectingFlow>>) =>
  Effect.gen(function* () {
    yield* play.change(switcher, COMPANY_B.companyId);
    yield* play.expect(switcher).toHaveAttribute("aria-disabled", "true");
    yield* Deferred.succeed(switchResult, CurrentCompanyMessage.SucceededSwitchCompany());
    yield* Deferred.succeed(
      refreshResult,
      CurrentCompanyMessage.SucceededRefreshCompanyState({
        refreshNumber: 1,
        state: SWITCHED_STATE,
        maybeDoneText: Option.none(),
      }),
    );
    yield* play.expect(switcher).toHaveValue(COMPANY_B.companyId);
    yield* play.expect(Locator.text("個人事業主 ・ メンバー")).toExist();
  });

describe("枠の現在の事業所の欄", () => {
  test("所属が 1 件なら、select でなく事業所名と事業形態・role を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* viewOf(init(currentOf(COMPANY_A)));
        s.expect(Locator.text("現在の事業所"))
          .toExist()
          .expect(Locator.text("事業所A"))
          .toExist()
          .expect(Locator.text("法人 ・ オーナー"))
          .toExist()
          .expect(switcher)
          .toBeAbsent();
      }),
    );
  });

  test("select で別の事業所を選ぶと切り替えを送り、読み直しの後に選んだ事業所を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const flow = yield* selectingFlow(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]));
        yield* flow.play.expect(switcher).toHaveValue(COMPANY_A.companyId);
        yield* switchedAndRefreshed(flow);
      }),
    );
  });

  test("現在の事業所が決まっていない所属は、「事業所を選択してください」を選んだ状態の select を出し、事業所の選択で切り替えを送り、読み直しの後に選んだ事業所を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const flow = yield* selectingFlow(unselectedOf([COMPANY_A, COMPANY_B]));
        yield* flow.play.expect(switcher).toHaveValue("");
        yield* flow.play.expect(Locator.text("事業所を選択してください")).toExist();
        yield* flow.play.expect(Locator.text("法人 ・ オーナー")).toBeAbsent();
        yield* switchedAndRefreshed(flow);
      }),
    );
  });

  test("現在の事業所が決まっていない所属が 1 件でも、select を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* viewOf(init(unselectedOf([COMPANY_A])));
        s.expect(switcher).toHaveValue("");
      }),
    );
  });
});

describe("現在の事業所の欄の操作", () => {
  test("select の選択は、切り替えを頼まずに選んだ事業所を event で知らせる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* viewOf(init(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B])));
        s.change(switcher, COMPANY_B.companyId).emitted(
          CurrentCompanyEvents.SelectedCompany({ companyId: COMPANY_B.companyId }),
        );
      }),
    );
  });

  test("page の操作中は select を無効にし、選んでも event を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* viewOf(init(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B])), true);
        s.expect(switcher)
          .toHaveAttribute("aria-disabled", "true")
          .change(switcher, COMPANY_B.companyId);
      }),
    );
  });

  test("切り替えの送信中は select を無効にして spinner を出し、選んでも event を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* viewOf({
          ...init(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B])),
          switching: Switching.Switching({ companyId: COMPANY_B.companyId }),
        });
        s.expect(switcher)
          .toHaveAttribute("aria-disabled", "true")
          .expect(Locator.tag("svg"))
          .toHaveCount(2)
          .change(switcher, COMPANY_A.companyId);
      }),
    );
  });
});
