import { describe, expect, test } from "bun:test";
import { Effect, type Scope } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { RevokeSession, RevokeSessionFailed, Sessions, SessionsMessage } from "./SessionsUi";

const scoped = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body));

const firefox = {
  id: "s1",
  userAgent: "Firefox on Linux",
  ipAddress: "127.0.0.1",
  expiresAtLabel: "2026/11/09 9:00",
};

describe("effect/ui の Scene は bun test で動く", () => {
  test("読み込み中は status を出し、結果が届くと一覧を出す", () =>
    scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Sessions, {});
        s.expect(HtmlLocator.role("heading", { name: "セッション" }))
          .toExist()
          .expect(HtmlLocator.role("status"))
          .toExist()
          .loaded("sessions", [firefox])
          .expect(HtmlLocator.role("status"))
          .toBeAbsent()
          .expect(HtmlLocator.role("listitem"))
          .toHaveText(/Firefox on Linux/);
      }),
    ));

  test("button を押すと Command が出て、失敗を返すと文言が出る", () =>
    scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Sessions, {});
        s.loaded("sessions", [firefox])
          .click(HtmlLocator.role("button", { name: "ログアウト" }))
          .expectExact(RevokeSession)
          .fail(RevokeSession, new RevokeSessionFailed())
          .expect(HtmlLocator.role("note"))
          .toHaveText("ログアウトに失敗しました");
      }),
    ));
});

describe("effect/ui の Story は bun test で動く", () => {
  test("message を送ると Command が保留になり、解決すると Model が変わる", () =>
    scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(Sessions, {});
        s.given((model) => model, { sessions: [firefox] })
          .send(SessionsMessage.ClickedRevoke({ id: "s1" }))
          .expectExact(RevokeSession);
        expect(s.pending[0]?.command.args).toEqual({ id: "s1" });
        s.resolve(RevokeSession, undefined);
        expect(s.model.notice).toBe("ログアウトしました");
      }),
    ));

  test("解決していない Command を残すと、scope を閉じる時に落ちる", async () => {
    const leftPending = scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(Sessions, {});
        s.given((model) => model, { sessions: [firefox] }).send(
          SessionsMessage.ClickedRevoke({ id: "s1" }),
        );
      }),
    );
    await expect(leftPending).rejects.toThrow();
  });
});
