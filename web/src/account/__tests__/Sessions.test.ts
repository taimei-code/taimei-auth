import { describe, expect } from "bun:test";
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
import { Sessions } from "../pages/Sessions";

const LIST = "GET /api/auth/list-sessions";

const HEADING = HtmlLocator.role("heading", { name: "セッション" });
const ITEM = HtmlLocator.role("listitem");
const LOADING = HtmlLocator.role("status");
const EMPTY = Locator.text("アクティブなセッションはありません。");

const openSessions = (api = wire({ [LIST]: answer([]) })) =>
  screenOf(HtmlPlay.make(Sessions.pipe(Component.provide(api.layer)), {}), api);

describe("セッションの画面", () => {
  it("読み込み中は status を出し、届くと各 session の端末と IP と期限を出して token を出さない", function* () {
    const api = wire({});
    const list = api.hold(LIST);
    const { ui } = yield* openSessions(api);
    yield* ui.sees(HEADING, Locator.text("アクティブなログインセッション一覧"), LOADING);
    yield* ui.misses(ITEM, EMPTY, ALERT);
    yield* list.answer(
      Response.json([
        {
          id: "s1",
          userAgent: "Firefox on Linux",
          ipAddress: "127.0.0.1",
          expiresAt: "2026-11-09T09:00:00.000Z",
          token: "session-token",
        },
        { id: "s2", userAgent: null, ipAddress: null, expiresAt: "2026-11-10T09:00:00.000Z" },
      ]),
    );
    yield* ui.expect(ITEM).toHaveCount(2);
    yield* ui.misses(LOADING, Locator.text("session-token"));
    yield* ui
      .expect(rowWith(ITEM, "Firefox"))
      .toHaveText("Firefox on LinuxIP: 127.0.0.1 ・ 期限: 2026/11/09 9:00");
    yield* ui
      .expect(rowWith(ITEM, "不明なデバイス"))
      .toHaveText("不明なデバイスIP: — ・ 期限: 2026/11/10 9:00");
    yield* ui.sees(
      Locator.text("セッションの個別ログアウト / 全デバイスからの一括ログアウトは実装予定です。"),
    );
  });

  it("応答が返らないと、上限の時間で待つのをやめ、時間切れと再読み込みの案内を出す", function* () {
    const api = wire({});
    api.hold(LIST);
    const { ui } = yield* openSessions(api);
    yield* responseLimitPasses;
    yield* ui
      .expect(ALERT)
      .toHaveText(
        "セッションの取得に失敗しました。応答が時間切れになりました。ページを再読み込みしてください。",
      );
    yield* ui.misses(EMPTY, LOADING);
  });

  it("空の一覧なら、session が無いと出す", function* () {
    const { ui } = yield* openSessions();
    yield* ui.sees(EMPTY);
    yield* ui.misses(ITEM, ALERT);
  });

  it.each([
    ["失敗の応答", UNEXPECTED_FAILURE],
    ["通信の失敗", networkDown],
  ])(
    "一覧の読み出しが%sなら失敗を alert で出し、session が無いとは出さない",
    function* ([, reply]) {
      const { ui, emitted } = yield* openSessions(wire({ [LIST]: reply }));
      yield* ui.expect(ALERT).toHaveText("セッションの取得に失敗しました");
      yield* ui.misses(EMPTY, LOADING);
      expect(emitted).toEqual([]);
    },
  );
});
