import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Option } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { CurrentCompanyMessage } from "../../account/current-company";
import { AccountMessage } from "../account/main";
import { ACCOUNT_PAGES } from "../account/pages";
import {
  SIGNED_IN,
  SIGNED_IN_USER,
  whileProfileUpdateAnswers,
} from "../../account/__tests__/better-auth-answers";
import { COMPANY_B } from "../../account/__tests__/company-memberships";
import { issuedTagsOf, runAccountAppAt, stateWithCurrent } from "./account-app-play";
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
          yield* play.expect(switcher).toBeDisabled(false);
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
          yield* play.expect(switcher).toBeDisabled(false);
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
        yield* play.expect(switcher).toBeDisabled(false);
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
