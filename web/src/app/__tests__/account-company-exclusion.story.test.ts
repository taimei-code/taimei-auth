import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Layer, Option, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { CurrentCompanyMessage } from "../../account/current-company";
import { CompaniesPage } from "../../account/page-contracts";
import {
  AddCompany,
  CompanyAdditionMessage,
  CompanyAdditionNoDeps,
} from "../../company/add-company";
import {
  LoadCandidates,
  OwnershipTransferMessage,
  OwnershipTransferNoDeps,
  TransferOwnership,
} from "../../membership/ownership-transfer";
import { CREATE, NAME_INPUT, OPEN_ADDITION } from "../../company/__tests__/add-company-play";
import { TRANSFER_PROPS } from "../../membership/__tests__/ownership-transfer-play";
import { OPEN_TRANSFER, TRANSFER } from "../../shared/__tests__/ownership-transfer-screen";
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
  END_OPERATION_BUTTON,
  OPERATING_TEXT,
  STAND_IN_PAGES,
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

const MATE = { userId: "user-mate", label: "メイト" };

const ignored = () => undefined;

type Play = AccountAppOpened["play"];

type Operation = Readonly<{
  prepare: (play: Play) => Effect.Effect<void, unknown>;
  start: Locator.Locator;
  refuse: Effect.Effect<unknown>;
}>;

const companiesParts = () => {
  const sent: Array<string> = [];
  const added = Deferred.makeUnsafe<CompanyAdditionMessage>();
  const transferred = Deferred.makeUnsafe<OwnershipTransferMessage>();
  const Addition = CompanyAdditionNoDeps.pipe(
    Component.provide(
      AddCompany.toLayer(() => {
        sent.push("AddCompany");
        return Deferred.await(added);
      }),
    ),
  );
  const Transfer = OwnershipTransferNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        LoadCandidates.toLayer(() =>
          Effect.succeed(OwnershipTransferMessage.SucceededLoadCandidates({ candidates: [MATE] })),
        ),
        TransferOwnership.toLayer(() => {
          sent.push("TransferOwnership");
          return Deferred.await(transferred);
        }),
      ),
    ),
  );
  const Parts = Html.component({
    name: "CompaniesParts",
    props: CompaniesPage.props,
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
    events: CompaniesPage.events,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.children(
        Addition(h, { onEmit: { AddedCompany: ignored, RequiredSignIn: ignored } }),
        Transfer(h, {
          props: TRANSFER_PROPS,
          onEmit: { TransferredOwnership: ignored, RequiredSignIn: ignored },
        }),
      ),
  });
  const addition: Operation = {
    prepare: (play) =>
      Effect.andThen(play.click(OPEN_ADDITION), play.type(NAME_INPUT, "新しい事業所")),
    start: CREATE,
    refuse: Deferred.succeed(
      added,
      CompanyAdditionMessage.FailedAddCompany({ failure: "Unexpected" }),
    ),
  };
  const transfer: Operation = {
    prepare: (play) => play.click(OPEN_TRANSFER),
    start: TRANSFER,
    refuse: Deferred.succeed(
      transferred,
      OwnershipTransferMessage.FailedTransferOwnership({ failure: "Unexpected" }),
    ),
  };
  return {
    pages: Layer.mergeAll(STAND_IN_PAGES, CompaniesPage.toLayer(Parts)),
    sent,
    addition,
    transfer,
  };
};

type PartsOperation = "addition" | "transfer";

const blockedWhileSwitching = (operation: PartsOperation) => {
  const parts = companiesParts();
  const { prepare, start } = parts[operation];
  const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
  return runAccountAppAt(
    "/account/companies",
    ({ play }) =>
      Effect.gen(function* () {
        yield* play.change(switcher, COMPANY_B.companyId);
        yield* prepare(play);
        yield* play.expect(start).toHaveAttribute("aria-disabled", "true");
        yield* Deferred.succeed(switched, CurrentCompanyMessage.SucceededSwitchCompany());
        yield* play.expect(start).toHaveAttributes(ENABLED);
        expect(parts.sent).toEqual([]);
        yield* play.click(start);
        expect(parts.sent).toHaveLength(1);
      }),
    { pages: parts.pages, answers: { switchCompany: () => Deferred.await(switched) } },
  );
};

describe("事業所の切替・再読込と操作の button の無効", () => {
  test("事業所の切替の送信中は、事業所の追加の「作成する」を押せない", async () => {
    await blockedWhileSwitching("addition");
  });

  test("事業所の切替の送信中は、オーナーの委譲の「委譲」を押せない", async () => {
    await blockedWhileSwitching("transfer");
  });

  test.each([
    "addition",
    "transfer",
  ] as const)("%s の送信中は枠の select を止め、選ばれても切り替えを送らず、失敗して済むと送る", async (operation) => {
    const parts = companiesParts();
    const { prepare, start, refuse } = parts[operation];
    await runAccountAppAt(
      "/account/companies",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* prepare(play);
          yield* play.expect(switcher).toHaveAttributes(ENABLED);
          yield* play.click(start);
          yield* play.expect(switcher).toBeDisabled();
          play.root.send(AccountMessage.SelectedCompany({ companyId: COMPANY_B.companyId }));
          yield* play.expect(start).toHaveAttribute("aria-disabled", "true");
          expect(countOf(issued, "SwitchCompany")).toBe(0);
          yield* refuse;
          yield* play.expect(switcher).toHaveAttributes(ENABLED);
          yield* play.change(switcher, COMPANY_B.companyId);
          expect(countOf(issued, "SwitchCompany")).toBe(1);
        }),
      { pages: parts.pages },
    );
  });
});
