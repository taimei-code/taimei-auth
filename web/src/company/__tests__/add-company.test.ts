import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { onAccountPage, SIGN_IN_REQUIRED } from "../../account/__tests__/account-page";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  screenOf,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { addedCompany } from "../../shared/__tests__/wire-rows";
import { CompanyAddition, CompanyAdditionEvents } from "../add-company";

const ADD = "POST /api/account/companies/add";

const OPEN = button("事業所を追加");
const DIALOG = HtmlLocator.role("dialog", { name: "事業所を追加" });
const NAME = HtmlLocator.label("事業所名");
const CORPORATE = HtmlLocator.label("法人");
const PERSONAL = HtmlLocator.label("個人事業主");
const CREATE = button("作成する");
const CLOSE = button("閉じる");
const NAME_ERROR = Locator.text("事業所名を入力してください。");

const ADD_FAILED = "事業所の作成に失敗しました。";
const ADDED = CompanyAdditionEvents.AddedCompany({ companyName: "新事業所" });

const openAddition = (isCompanyChanging = false) => {
  const api = wire({
    [ADD]: answer(addedCompany("新事業所")),
  });
  return screenOf(
    HtmlPlay.make(CompanyAddition.pipe(onAccountPage(api, { isCompanyChanging })), {}),
    api,
  );
};

const typedDialog = Effect.gen(function* () {
  const opened = yield* openAddition();
  yield* opened.ui.click(OPEN);
  yield* opened.ui.type(NAME, "新事業所");
  return opened;
});

describe("事業所の追加の dialog", () => {
  it("開く button を押すと、題名、説明、名前の欄、法人を選んだ事業形態、作成の button を出す", function* () {
    const { ui } = yield* openAddition();
    yield* ui.misses(DIALOG);
    yield* ui.click(OPEN);
    yield* ui.sees(
      DIALOG,
      CREATE,
      HtmlLocator.role("form", { name: "事業所追加フォーム" }),
      HtmlLocator.role("group", { name: "事業形態" }),
      Locator.text(
        "新しい事業所を作成します。作成後は自動でこの事業所に切り替わり、あなたがオーナーになります。",
      ),
      Locator.text("法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)"),
    );
    yield* ui.expect(CORPORATE).toBeChecked();
    yield* ui.expect(PERSONAL).toBeChecked(false);
  });

  it("前後の空白を除いた名前と選んだ事業形態を送り、成功で dialog を閉じて作った名前を知らせる", function* () {
    const { ui, api, emitted } = yield* typedDialog;
    yield* ui.type(NAME, " 新事業所 ");
    yield* ui.click(PERSONAL);
    yield* ui.expect(PERSONAL).toBeChecked();
    yield* ui.click(CREATE);
    expect(api.bodyOf(ADD)).toEqual({ name: "新事業所", org_code: "PERSONAL" });
    expect(emitted).toEqual([ADDED]);
    yield* ui.misses(CREATE);
    yield* ui.finishClosingDialog;
    yield* ui.misses(DIALOG);
  });

  it("空白だけの名前は送らず、入力を促して欄へ focus を移す", function* () {
    const { ui, api } = yield* typedDialog;
    yield* ui.type(NAME, "  ");
    yield* ui.misses(NAME_ERROR);
    yield* ui.click(CREATE);
    yield* ui.sees(NAME_ERROR);
    yield* ui.expect(NAME).toBeFocused();
    expect(api.countOf(ADD)).toBe(0);
  });

  it("事業所の切り替えの途中は、作成を押せず、Enter で送っても作らないが、空の名前の入力は促す", function* () {
    const { ui, api } = yield* openAddition(true);
    yield* ui.click(OPEN);
    yield* ui.submit(NAME);
    yield* ui.sees(NAME_ERROR);
    yield* ui.type(NAME, "新事業所");
    yield* ui.blocked(CREATE);
    yield* ui.submit(NAME);
    expect(api.countOf(ADD)).toBe(0);
  });

  it("送信中は、名前と事業形態の入力と、閉じる操作を受け付けない", function* () {
    const { ui, api } = yield* typedDialog;
    api.hold(ADD);
    yield* ui.click(CREATE);
    yield* ui.expect(NAME).toBeDisabled();
    yield* ui.expect(CORPORATE).toBeDisabled();
    yield* ui.expect(CLOSE).toBeDisabled();
  });

  it("失敗した後に閉じて開き直すと、入力も失敗の文言も残らない", function* () {
    const { ui, api } = yield* typedDialog;
    api.on(ADD, () => new Response(null, { status: 500 }));
    yield* ui.click(PERSONAL);
    yield* ui.click(CREATE);
    yield* ui.click(CLOSE);
    yield* ui.finishClosingDialog;
    yield* ui.click(OPEN);
    yield* ui.expect(NAME).toHaveValue("");
    yield* ui.expect(CORPORATE).toBeChecked();
    yield* ui.misses(ALERT);
  });
});

describeOperation("事業所の追加", {
  open: () => typedDialog,
  start: { form: Locator.tag("form"), button: CREATE },
  request: ADD,
  failures: [["Unexpected", ADD_FAILED]],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      yield* ui.expect(Locator.inside(DIALOG, ALERT)).toHaveText(text);
      yield* ui.expect(NAME).toHaveValue("新事業所");
      yield* ui.enabled(NAME, CREATE);
      expect(emitted).toEqual([]);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});
