import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { failed, onAccountPage, SIGN_IN_REQUIRED } from "../../account/__tests__/account-page";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  answer,
  button,
  it,
  screenOf,
  SPINNER,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { CompanyDeletion, CompanyDeletionEvents } from "../company-deletion";

const DELETE = "POST /api/account/companies/company-a/delete";

const OPEN = button("削除する");
const DIALOG = HtmlLocator.role("dialog", { name: "事業所削除の確認" });
const CONFIRM = Locator.inside(DIALOG, OPEN);
const CANCEL = button("キャンセル");

const DELETE_FAILED = "事業所の削除に失敗しました。";

const PROPS = {
  companyId: "company-a",
  companyName: "事業所A",
  isLastCompany: false,
  isSaving: false,
};

const openDeletion = Effect.gen(function* () {
  const api = wire({ [DELETE]: answer({ ok: true, account_deleted: false }) });
  return yield* screenOf(HtmlPlay.make(CompanyDeletion.pipe(onAccountPage(api)), PROPS), api);
});

const confirming = Effect.gen(function* () {
  const opened = yield* openDeletion;
  yield* opened.ui.click(OPEN);
  return opened;
});

describe("事業所の削除の確認", () => {
  it("キャンセルすると、何も送らずに dialog を閉じる", function* () {
    const { ui, api } = yield* openDeletion;
    yield* ui.misses(DIALOG);
    yield* ui.click(OPEN);
    yield* ui.sees(CONFIRM);
    yield* ui.click(CANCEL);
    yield* ui.misses(CONFIRM);
    yield* ui.finishClosingDialog;
    yield* ui.misses(DIALOG);
    expect(api.countOf(DELETE)).toBe(0);
  });

  it("削除できると、dialog を閉じて削除した事業所の名前を知らせる", function* () {
    const { ui, emitted } = yield* confirming;
    yield* ui.click(CONFIRM);
    yield* ui.misses(CONFIRM);
    expect(emitted).toEqual([CompanyDeletionEvents.DeletedCompany({ companyName: "事業所A" })]);
  });

  it("アカウントも消えた時は、削除の途中のまま何も知らせない", function* () {
    const { ui, api, emitted } = yield* confirming;
    api.on(DELETE, answer({ ok: true, account_deleted: true }));
    yield* ui.click(CONFIRM);
    yield* ui.blocked(CONFIRM);
    yield* ui.sees(Locator.inside(CONFIRM, SPINNER));
    expect(emitted).toEqual([]);
  });

  it("確認を開いた後に保存の送信が始まると、削除を送れない", function* () {
    const { ui, setProps } = yield* confirming;
    yield* setProps({ ...PROPS, isSaving: true });
    yield* ui.blocked(CONFIRM);
  });
});

describeOperation("事業所の削除", {
  open: () => confirming,
  start: { button: CONFIRM },
  request: DELETE,
  failures: [
    ["Forbidden", "この事業所を削除する権限がないか、既に削除されています。"],
    ["LastOwner", DELETE_FAILED],
    ["Unexpected", DELETE_FAILED],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      yield* ui.misses(CONFIRM);
      yield* ui.finishClosingDialog;
      yield* ui.click(OPEN);
      yield* ui.sees(CONFIRM);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});
