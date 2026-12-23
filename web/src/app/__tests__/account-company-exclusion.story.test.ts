import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Option } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { CurrentCompanyMessage } from "../../account/current-company";
import {
  type CompaniesApi,
  companiesApi,
  OWNED_COMPANY,
  MEMBERSHIPS,
  membershipsAnswer,
  SWITCH,
} from "../../company/__tests__/companies-play";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { AccountMessage } from "../account/main";
import { ACCOUNT_PAGES } from "../account/pages";
import {
  SIGNED_IN,
  SIGNED_IN_USER,
  whileProfileUpdateAnswers,
} from "../../account/__tests__/better-auth-answers";
import { COMPANY_B } from "../../account/__tests__/company-memberships";
import {
  type AccountAppOpened,
  countOf,
  issuedTagsOf,
  runAccountAppAt,
  stateWithCurrent,
} from "./account-app-play";
import {
  COMPANY_OPERATIONS,
  OPERATION_NAMES,
  OPERATIONS_ON_COMPANIES,
  type OperationName,
  refreshCountOf,
  runCompaniesApp,
  startHeld,
} from "./account-companies-play";
import {
  END_OPERATION_BUTTON,
  OPERATING_TEXT,
  START_OPERATION_BUTTON,
} from "./account-stand-in-pages";

const switcher = HtmlLocator.label("事業所を切り替え");
const startOperation = HtmlLocator.role("button", { name: START_OPERATION_BUTTON });
const endOperation = HtmlLocator.role("button", { name: END_OPERATION_BUTTON });
const operating = Locator.text(OPERATING_TEXT);

const refreshedOnB = (refreshNumber: number) =>
  CurrentCompanyMessage.SucceededRefreshCompanyState({
    refreshNumber,
    state: stateWithCurrent(COMPANY_B),
    maybeDoneText: Option.none(),
  });

describe("招待だけを描く仮のメンバーの page", () => {
  test("本物のメンバーの page が ACCOUNT_PAGES に入るまでだけ置く (入ったら account-members-stand-in.ts を消す)", async () => {
    await runAccountAppAt(
      "/account/members",
      ({ play }) => play.expect(Locator.text("エラーが発生しました")).toExist(),
      { pages: ACCOUNT_PAGES },
    );
  });
});

describe("事業所の切替・再読込とページの操作の排他", () => {
  test("操作が何も動いていない時は、サイドバーの select が切替の Command を出す", async () => {
    const issued = await runAccountAppAt("/account/companies", ({ play, issued }) =>
      Effect.gen(function* () {
        yield* play.change(switcher, COMPANY_B.companyId);
        return issuedTagsOf(issued);
      }),
    );
    expect(issued).toContain("SwitchCompany");
  });

  test("事業所の切り替えの途中に事業所の page の操作を始めても始まらず、切り替えと読み直しが済むと始められる", async () => {
    const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
    await runAccountAppAt(
      "/account/companies",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* play.click(startOperation);
          yield* play.expect(operating).toBeAbsent();
          yield* Deferred.succeed(switched, CurrentCompanyMessage.SucceededSwitchCompany());
          yield* play.expect(switcher).toHaveAttributes(ENABLED);
          yield* play.click(startOperation);
          yield* play.expect(operating).toExist();
        }),
      {
        answers: {
          switchCompany: () => Deferred.await(switched),
          refreshCompanyState: (refreshNumber) => Effect.succeed(refreshedOnB(refreshNumber)),
        },
      },
    );
  });

  test("現在の事業所の読み直しの途中に事業所の page の操作を始めても始まらない", async () => {
    const refreshed = Deferred.makeUnsafe<CurrentCompanyMessage>();
    await runAccountAppAt(
      "/account/members",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* play.expect(switcher).toHaveAttributes(ENABLED);
          yield* play.click(startOperation);
          yield* play.expect(operating).toBeAbsent();
          yield* Deferred.succeed(refreshed, refreshedOnB(1));
          yield* play.click(startOperation);
          yield* play.expect(operating).toExist();
        }),
      { answers: { refreshCompanyState: () => Deferred.await(refreshed) } },
    );
  });

  test("招待の送信中に取消を、取消中に送信を、今までどおり受け付ける", async () => {
    const countWhileHeld = (name: OperationName, started: OperationName) =>
      whileOperating(name, (opened, _held, api) =>
        Effect.map(startHeld(opened, api, started), () =>
          api.countOf(COMPANY_OPERATIONS[started].request),
        ),
      );
    expect({
      revokeWhileSending: await countWhileHeld("invitation", "revocation"),
      sendWhileRevoking: await countWhileHeld("revocation", "invitation"),
    }).toEqual({ revokeWhileSending: 1, sendWhileRevoking: 1 });
  });

  test("事業所の切替・再読込の最中でも、プロフィールの保存は Command を出す", async () => {
    const sent = await whileProfileUpdateAnswers(SIGNED_IN, (bodies) =>
      runAccountAppAt(
        "/account",
        ({ play }) =>
          Effect.gen(function* () {
            yield* play.change(switcher, COMPANY_B.companyId);
            yield* play.expect(switcher).toBeDisabled();
            yield* play.click(HtmlLocator.role("button", { name: "保存" }));
            yield* play.expect(Locator.text("保存しました。")).toExist();
            yield* play.expect(switcher).toBeDisabled();
            return bodies;
          }),
        { pages: ACCOUNT_PAGES, answers: { switchCompany: () => Effect.never } },
      ),
    );
    expect(sent).toEqual([JSON.stringify({ name: SIGNED_IN_USER.name })]);
  });

  test("保存の送信中に別の事業所を選んでも、選んだ Message は切替の Command を出さず、保存の成功が届けば事業所の状態の読み直しを頼む", async () => {
    const api = companiesApi();
    await runCompaniesApp(
      api,
      (opened) =>
        Effect.gen(function* () {
          const held = yield* startHeld(opened, api, "save");
          opened.play.root.send(AccountMessage.SelectedCompany({ companyId: COMPANY_B.companyId }));
          held[0]?.(COMPANY_OPERATIONS.save.succeeded());
          yield* arrived;
          yield* arrived;
          expect(countOf(opened.issued, "SwitchCompany")).toBe(0);
          expect(refreshCountOf(api)).toBe(1);
        }),
      { path: COMPANY_OPERATIONS.save.path },
    );
  });

  test("事業所の page の操作の途中は枠の select を止め、選ばれても切り替えを送らず、操作が済むと送る", async () => {
    const issued = await runAccountAppAt("/account/company-settings", ({ play, issued }) =>
      Effect.gen(function* () {
        yield* play.click(startOperation);
        yield* play.expect(operating).toExist();
        yield* play.expect(switcher).toBeDisabled();
        play.root.send(AccountMessage.SelectedCompany({ companyId: COMPANY_B.companyId }));
        yield* play.expect(operating).toExist();
        const whileOperating = issuedTagsOf(issued).filter((tag) => tag === "SwitchCompany");
        yield* play.click(endOperation);
        yield* play.expect(switcher).toHaveAttributes(ENABLED);
        yield* play.change(switcher, COMPANY_B.companyId);
        return {
          whileOperating,
          afterOperation: issuedTagsOf(issued).filter((tag) => tag === "SwitchCompany"),
        };
      }),
    );
    expect(issued).toEqual({ whileOperating: [], afterOperation: ["SwitchCompany"] });
  });
});

const switchRequested = AccountMessage.SelectedCompany({ companyId: COMPANY_B.companyId });

const blockedWhileCompanyChanging = (name: OperationName) => {
  const api = companiesApi();
  const { path, arrange, prepare, start, request } = COMPANY_OPERATIONS[name];
  const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
  return runCompaniesApp(
    api,
    ({ play }) =>
      Effect.gen(function* () {
        yield* arrange(api, play);
        api.hold(request);
        const refreshed = api.hold(MEMBERSHIPS);
        play.root.send(switchRequested);
        yield* prepare(play);
        yield* play.expect(start).toHaveAttribute("aria-disabled", "true");
        yield* Deferred.succeed(switched, CurrentCompanyMessage.SucceededSwitchCompany());
        yield* arrived;
        yield* play.expect(start).toHaveAttribute("aria-disabled", "true");
        refreshed[0]?.(membershipsAnswer(OWNED_COMPANY, [OWNED_COMPANY, COMPANY_B]));
        yield* arrived;
        yield* play.expect(start).toHaveAttributes(ENABLED);
        expect(api.countOf(request)).toBe(0);
        yield* play.click(start);
        yield* arrived;
        expect(api.countOf(request)).toBe(1);
      }),
    { path, answers: { switchCompany: () => Deferred.await(switched) } },
  );
};

const listSwitch = Locator.inside(HtmlLocator.role("main"), SWITCH);

const whileOperating = <A, E>(
  name: OperationName,
  body: (
    opened: AccountAppOpened,
    held: Array<(response: Response) => void>,
    api: CompaniesApi,
  ) => Effect.Effect<A, E>,
) => {
  const api = companiesApi();
  return runCompaniesApp(
    api,
    (opened) => Effect.flatMap(startHeld(opened, api, name), (held) => body(opened, held, api)),
    {
      path: COMPANY_OPERATIONS[name].path,
      answers: {
        switchCompany: () =>
          Effect.succeed(CurrentCompanyMessage.FailedSwitchCompany({ failure: "Forbidden" })),
      },
    },
  );
};

describe("事業所の切替・再読込と操作の button の無効", () => {
  test("事業所の切替の送信中は、事業所の追加の「作成する」を押せない", async () => {
    await blockedWhileCompanyChanging("addition");
  });

  test("事業所の切替の送信中は、オーナーの委譲の「委譲」を押せない", async () => {
    await blockedWhileCompanyChanging("transfer");
  });

  test("事業所の切替の送信中は、所属事業所の「抜ける」を押せない", async () => {
    await blockedWhileCompanyChanging("leave");
  });

  test("事業所の切替の送信中は、事業所の削除の確定の「削除する」を押せない", async () => {
    await blockedWhileCompanyChanging("deletion");
  });

  test("事業所の切替の送信中は、事業所設定の「保存」を押せない", async () => {
    await blockedWhileCompanyChanging("save");
  });

  test("事業所の切替の送信中は、招待の「招待する」と「取消」を押せない", async () => {
    await blockedWhileCompanyChanging("invitation");
    await blockedWhileCompanyChanging("revocation");
  });

  test.each(
    OPERATION_NAMES,
  )("%s の送信中は枠の select を止め、選ばれても切り替えを送らず、失敗して済むと送る", async (name) => {
    await whileOperating(name, ({ play, issued }, held) =>
      Effect.gen(function* () {
        yield* play.expect(switcher).toBeDisabled();
        play.root.send(switchRequested);
        yield* play.expect(switcher).toBeDisabled();
        expect(countOf(issued, "SwitchCompany")).toBe(0);
        held[0]?.(new Response(null, { status: 500 }));
        yield* arrived;
        yield* COMPANY_OPERATIONS[name].settleFailure(play);
        yield* play.expect(switcher).toHaveAttributes(ENABLED);
        play.root.send(switchRequested);
        yield* play.expect(switcher).toHaveAttributes(ENABLED);
        expect(countOf(issued, "SwitchCompany")).toBe(1);
      }),
    );
  });

  test("所属事業所の画面の追加・抜ける・委譲が送信中の間は、一覧の「切替」の Message が届いても、切替の Command を出さない", async () => {
    for (const name of OPERATIONS_ON_COMPANIES) {
      await whileOperating(name, ({ play, issued }) =>
        Effect.gen(function* () {
          play.root.send(switchRequested);
          yield* play.expect(switcher).toBeDisabled();
          expect(countOf(issued, "SwitchCompany")).toBe(0);
        }),
      );
    }
  });

  test("追加・抜ける・委譲が送信中の間は、サイドバーの select を押せない", async () => {
    for (const name of OPERATIONS_ON_COMPANIES) {
      await whileOperating(name, ({ play }) => play.expect(switcher).toBeDisabled());
    }
  });

  test("追加の送信中は、所属事業所の一覧の「切替」を押せない", async () => {
    await whileOperating("addition", ({ play }) =>
      play.expect(listSwitch).toHaveAttribute("aria-disabled", "true"),
    );
  });
});
