import { describe } from "bun:test";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  ALERT,
  answer,
  it,
  networkDown,
  responseLimitPasses,
  rowWith,
  screenOf,
  UNEXPECTED_FAILURE,
  wire,
} from "../../shared/__tests__/screen";
import { Connections } from "../pages/Connections";

const LIST = "GET /api/auth/list-accounts";

const HEADING = HtmlLocator.role("heading", { name: "連携アカウント" });
const ITEM = HtmlLocator.role("listitem");
const LOADING = HtmlLocator.role("status");
const EMPTY = Locator.text("連携アカウントはありません。");

const openConnections = (api = wire({ [LIST]: answer([]) })) =>
  screenOf(HtmlPlay.make(Connections.pipe(Component.provide(api.layer)), {}), api);

describe("連携アカウントの画面", () => {
  it("読み込み中は status を出し、届くと連携先の名前と account id を出す。GitHub 以外は icon の代わりに頭文字を出す", function* () {
    const api = wire({});
    const list = api.hold(LIST);
    const { ui } = yield* openConnections(api);
    yield* ui.sees(HEADING, Locator.text("外部サービスとの連携状況"), LOADING);
    yield* ui.misses(ITEM, EMPTY, ALERT);
    yield* list.answer(
      Response.json([
        { id: "a1", providerId: "github", accountId: "12345", scopes: ["user"] },
        { id: "a2", providerId: "google", accountId: "67890", scopes: [] },
      ]),
    );
    yield* ui.misses(LOADING);
    yield* ui.expect(ITEM).toHaveCount(2);
    yield* ui.expect(rowWith(ITEM, "12345")).toHaveText("GitHub12345");
    yield* ui.expect(rowWith(ITEM, "67890")).toHaveText("ggoogle67890");
    yield* ui.sees(Locator.text("連携の追加 / 解除は実装予定です。"));
  });

  it("応答が返らないと、上限の時間で待つのをやめ、時間切れと再読み込みの案内を出す", function* () {
    const api = wire({});
    api.hold(LIST);
    const { ui } = yield* openConnections(api);
    yield* responseLimitPasses;
    yield* ui
      .expect(ALERT)
      .toHaveText(
        "連携アカウントの取得に失敗しました。応答が時間切れになりました。ページを再読み込みしてください。",
      );
    yield* ui.misses(EMPTY, LOADING);
  });

  it("空の一覧なら、連携アカウントが無いと出す", function* () {
    const { ui } = yield* openConnections();
    yield* ui.sees(EMPTY);
    yield* ui.misses(ITEM, ALERT);
  });

  it.each([
    ["失敗の応答", UNEXPECTED_FAILURE],
    ["通信の失敗", networkDown],
  ])(
    "一覧の読み出しが%sなら失敗を alert で出し、連携アカウントが無いとは出さない",
    function* ([, reply]) {
      const { ui } = yield* openConnections(wire({ [LIST]: reply }));
      yield* ui.expect(ALERT).toHaveText("連携アカウントの取得に失敗しました");
      yield* ui.misses(EMPTY, LOADING);
    },
  );
});
