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
  refused,
  responseLimitPasses,
  screenOf,
  SELF,
  SPINNER,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { memberOnWire } from "../../shared/__tests__/wire-rows";
import { OwnershipTransfer, OwnershipTransferEvents } from "../ownership-transfer";

const LIST = "GET /api/account/companies/company-a/members";
const TRANSFER = "POST /api/account/companies/company-a/transfer-ownership";

const OPEN = button(/のオーナーを委譲$/);
const DIALOG = HtmlLocator.role("dialog", { name: "オーナーを委譲" });
const CLOSE = button("閉じる");
const CHOOSE = button(/ に委譲$/);
const rowOf = (label: string) => {
  const shown = `${label} (${label}@example.com)`;
  return Locator.text(`${shown}${shown} に委譲`);
};
const chooseOf = (label: string) => Locator.inside(rowOf(label), CHOOSE);
const spinnerOf = (label: string) => Locator.inside(rowOf(label), SPINNER);
const LOADING = Locator.text("読み込み中…");
const DESCRIPTION = Locator.text(
  "「事業所A」のオーナーを別のメンバーに委譲します。あなたは管理者になります。",
);

const LOAD_FAILED = "メンバーの取得に失敗しました。";
const TRANSFER_FAILED = "オーナー委譲に失敗しました。";

const PROPS = {
  companyId: "company-a",
  companyName: "事業所A",
  selfUserId: SELF.id,
  showsOpener: true,
};

const members = (...mates: ReadonlyArray<string>) => ({
  members: [
    memberOnWire(SELF.id, "自分", "OWNER"),
    ...mates.map((id) => memberOnWire(id, id, "MEMBER")),
  ],
});

const openTransfer = Effect.gen(function* () {
  const api = wire({ [LIST]: answer(members("mate", "other")), [TRANSFER]: answer({ ok: true }) });
  return yield* screenOf(HtmlPlay.make(OwnershipTransfer.pipe(onAccountPage(api)), PROPS), api);
});

const choosing = Effect.gen(function* () {
  const opened = yield* openTransfer;
  yield* opened.ui.click(OPEN);
  return opened;
});

describe("オーナーの委譲の候補", () => {
  it("開くと、題名と事業所の名前を入れた説明を出し、読み込みの後に自分を除くメンバーを並べる", function* () {
    const { ui, api } = yield* openTransfer;
    const list = api.hold(LIST);
    yield* ui.misses(DIALOG);
    yield* ui.click(OPEN);
    yield* ui.sees(DIALOG, DESCRIPTION, LOADING);
    yield* list.answer(Response.json(members("mate")));
    yield* ui.misses(LOADING, Locator.text("自分"));
    yield* ui.sees(rowOf("mate"));
    expect(api.countOf(LIST)).toBe(1);
  });

  it.each([
    [
      "委譲できる相手が居ない",
      answer(members()),
      "委譲できるメンバーがいません。先にメンバーを招待してください。",
    ],
    ["一覧の取得に失敗した", () => new Response(null, { status: 500 }), LOAD_FAILED],
  ])("%s時は、その旨を出す", function* ([, reply, shown]) {
    const { ui, api } = yield* openTransfer;
    api.on(LIST, reply);
    yield* ui.click(OPEN);
    yield* ui.sees(Locator.inside(DIALOG, Locator.text(shown, { exact: true })));
  });

  it("一覧の取得が時間切れになると、その旨を出す", function* () {
    const { ui, api } = yield* openTransfer;
    api.hold(LIST);
    yield* ui.click(OPEN);
    yield* responseLimitPasses;
    yield* ui.sees(
      Locator.text(`${LOAD_FAILED}応答が時間切れになりました。ページを再読み込みしてください。`),
    );
  });

  it("dialog を閉じた後に一覧の取得が session 切れで返っても、ログインを頼む", function* () {
    const { ui, api, emitted } = yield* openTransfer;
    const list = api.hold(LIST);
    yield* ui.click(OPEN);
    yield* ui.click(CLOSE);
    yield* ui.finishClosingDialog;
    yield* list.answer(refused("Unauthorized"));
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });

  it("閉じて開き直した後に届いた、前に開いた時の一覧は出さない", function* () {
    const { ui, api } = yield* openTransfer;
    const list = api.hold(LIST);
    yield* ui.click(OPEN);
    yield* ui.click(CLOSE);
    yield* ui.finishClosingDialog;
    yield* ui.click(OPEN);
    yield* list.answer(Response.json(members("stale")));
    yield* ui.misses(rowOf("stale"));
    yield* ui.sees(LOADING);
    yield* list.answer(Response.json(members("mate")));
    yield* ui.sees(rowOf("mate"));
  });
});

describe("オーナーの委譲の送信", () => {
  it("選んだ相手を送り、成功で dialog を閉じて相手の名前を知らせる", function* () {
    const { ui, api, emitted } = yield* choosing;
    yield* ui.click(chooseOf("other"));
    expect(api.bodyOf(TRANSFER)).toEqual({ to_user_id: "other" });
    expect(emitted).toEqual([
      OwnershipTransferEvents.TransferredOwnership({ memberLabel: "other" }),
    ]);
    yield* ui.misses(CHOOSE);
    yield* ui.finishClosingDialog;
    yield* ui.misses(DIALOG);
  });

  it("送信中は、押した相手の行だけを処理中にし、どの行の委譲も閉じる操作も受け付けない", function* () {
    const { ui, api } = yield* choosing;
    api.hold(TRANSFER);
    yield* ui.click(chooseOf("mate"));
    yield* ui.sees(spinnerOf("mate"));
    yield* ui.misses(spinnerOf("other"));
    yield* ui.blocked(chooseOf("mate"), chooseOf("other"));
    yield* ui.expect(CLOSE).toBeDisabled();
  });

  it("失敗の後にもう一度送ると、前の失敗の文言を消す", function* () {
    const { ui, api } = yield* choosing;
    api.on(TRANSFER, () => new Response(null, { status: 500 }));
    yield* ui.click(chooseOf("mate"));
    api.hold(TRANSFER);
    yield* ui.click(chooseOf("mate"));
    yield* ui.misses(ALERT);
  });

  it("dialog を開いた後に親の事業所が替わっても、開いた時の事業所の委譲を送る", function* () {
    const { ui, api, setProps } = yield* choosing;
    yield* setProps({ ...PROPS, companyId: "company-b", companyName: "事業所B" });
    yield* ui.sees(DESCRIPTION);
    yield* ui.click(chooseOf("mate"));
    expect(api.countOf(TRANSFER)).toBe(1);
  });
});

describe("オーナーの委譲を開く button", () => {
  it("親が出すのをやめると button は消えるが開いている dialog は残り、出し直すと focus を移す", function* () {
    const { ui, setProps } = yield* choosing;
    yield* setProps({ ...PROPS, showsOpener: false });
    yield* ui.misses(OPEN);
    yield* ui.sees(DIALOG, chooseOf("mate"));
    yield* setProps(PROPS);
    yield* ui.expect(OPEN).toBeFocused();
  });
});

describeOperation("オーナーの委譲", {
  open: () => choosing,
  start: { button: chooseOf("mate") },
  request: TRANSFER,
  failures: [
    ["LastOwner", TRANSFER_FAILED],
    ["Unexpected", TRANSFER_FAILED],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      yield* ui.expect(Locator.inside(DIALOG, ALERT)).toHaveText(text);
      yield* ui.enabled(chooseOf("mate"), chooseOf("other"));
      expect(emitted).toEqual([]);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});
