import { describe, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import { AccountDeletion, AccountDeletionNoDeps } from "../account-deletion";
import { accountDeletionAnswering, LAST_OWNER_TEXT, modelsAfterRefusal } from "./deleting-account";

const button = (name: string) => HtmlLocator.role("button", { name });

const alert = HtmlLocator.role("alert");

describe("退会の確認の dialog", () => {
  test("退会が拒まれた文言は、dialog が閉じ終わってから alert で出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const { closing, closed } = yield* modelsAfterRefusal;
        const s = yield* HtmlScene.make(AccountDeletionNoDeps, {});
        s.given(closing).expect(alert).toBeAbsent();
        s.given(closed).expect(alert).toHaveText(LAST_OWNER_TEXT);
      }),
    );
  });

  test("退会の欄は取り消せないことを添え、開いた dialog は題と説明とキャンセルを出し、送信中はキャンセルを止める", async () => {
    const wire = accountDeletionAnswering();
    wire.neverAnswer();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AccountDeletion.pipe(Component.provide(wire.layer)), {});
        yield* play.expect(HtmlLocator.role("heading", { name: "危険な操作" })).toExist();
        yield* play.expect(Locator.text("すべてのデータが削除され、復元できません。")).toExist();
        const dialog = HtmlLocator.role("dialog", { name: "退会の確認" });
        yield* play.expect(dialog).toBeAbsent();
        yield* play.click(button("退会する"));
        yield* play.expect(dialog).toExist();
        yield* play
          .expect(Locator.text("本当にアカウントを削除しますか? この操作は取り消せません。"))
          .toExist();
        yield* play.click(button("キャンセル"));
        yield* play.expect(dialog).toBeAbsent();
        yield* play.click(button("退会する"));
        yield* play.click(button("退会を確定する"));
        yield* play.expect(button("キャンセル")).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(button("退会を確定する")).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(button("閉じる")).toBeDisabled();
        yield* play.expect(dialog).toExist();
        yield* advanceClock(SPA_RESPONSE_LIMIT);
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });
});
