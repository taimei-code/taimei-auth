import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { PageOperations } from "../../account/page-operations";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  askedToClose,
  keptWhileClosing,
  settledClosed,
} from "../../shared/__tests__/settled-dialog";
import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { AddCompany, CompanyAdditionMessage, CompanyAdditionNoDeps } from "../add-company";
import {
  ADD_FAILED,
  CLOSE_ADDITION,
  COMPANY_NAME,
  CREATE,
  ADDITION_DIALOG,
  NAME_INPUT,
  OPEN_ADDITION,
  openAdditionHost,
} from "./add-company-play";

const DIALOG_KEY = "add-company";

const CORPORATE = HtmlLocator.label("法人");
const PERSONAL = HtmlLocator.label("個人事業主");

const additionScene = Effect.map(HtmlScene.make(CompanyAdditionNoDeps, {}), (s) =>
  s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
);

type AdditionScene = Effect.Success<typeof additionScene>;

const scene = (body: (s: AdditionScene) => void) => runScoped(Effect.map(additionScene, body));

const submitted = (s: AdditionScene) =>
  s.click(OPEN_ADDITION).type(NAME_INPUT, COMPANY_NAME).click(CREATE).expectExact(AddCompany);

describe("事業所の追加の dialog", () => {
  test("開いている間は操作でき、閉じる animation の間は中身を操作できない", async () => {
    await scene((s) => {
      s.click(OPEN_ADDITION).type(NAME_INPUT, COMPANY_NAME).expect(CREATE).toExist();
      askedToClose(s, DIALOG_KEY);
      keptWhileClosing(s, DIALOG_KEY).expect(NAME_INPUT).toHaveValue(COMPANY_NAME);
      s.expect(CREATE).toBeAbsent();
      settledClosed(s, DIALOG_KEY).expect(NAME_INPUT).toBeAbsent();
    });
  });

  test("題名、説明、名前の欄、法人を選んだ事業形態、作成の button を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const { play } = yield* openAdditionHost(replyingSpaHttpClient().layer);
        yield* play.expect(ADDITION_DIALOG).toBeAbsent();
        yield* play.click(OPEN_ADDITION);
        yield* play.expect(ADDITION_DIALOG).toExist();
        for (const text of [
          "新しい事業所を作成します。作成後は自動でこの事業所に切り替わり、あなたがオーナーになります。",
          "法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)",
          "事業形態",
        ]) {
          yield* play.expect(Locator.text(text)).toExist();
        }
        yield* play.expect(CORPORATE).toBeChecked();
        yield* play.click(PERSONAL);
        yield* play.expect(PERSONAL).toBeChecked();
        yield* play.expect(CORPORATE).toBeChecked(false);
      }),
    );
  });

  test("送信中は、名前と事業形態と作成すると閉じるを押せず、失敗すると文言を出して押せる状態へ戻る", async () => {
    await scene((s) => {
      submitted(s).keepPending(AddCompany);
      s.expect(NAME_INPUT).toBeDisabled();
      s.expect(CORPORATE).toBeDisabled();
      s.expect(CREATE).toHaveAttribute("aria-disabled", "true");
      s.expect(CLOSE_ADDITION).toBeDisabled();
      s.resolve(AddCompany, CompanyAdditionMessage.FailedAddCompany({ failure: "Unexpected" }));
      s.expect(HtmlLocator.role("alert")).toHaveText(ADD_FAILED);
      s.expect(NAME_INPUT).toHaveAttributes(ENABLED);
    });
  });
});
