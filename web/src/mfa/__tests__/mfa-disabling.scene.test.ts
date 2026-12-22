import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, runHoldingSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { keptWhileClosing, settledClosed } from "../../shared/__tests__/settled-dialog";
import { DisableMfa, MfaDisablingMessage, MfaDisablingNoDeps } from "../mfa-disabling";
import {
  button,
  CANCEL,
  CLOSE,
  CODE_INPUT,
  DISABLE,
  SUBMIT_DISABLE,
} from "../../shared/__tests__/mfa-screen";
import { openDisablingHost } from "./mfa-play";

const RECOVERY_INPUT = HtmlLocator.label("リカバリーコード");
const USE_RECOVERY = button("リカバリーコードを使う");
const USE_TOTP = button("認証アプリの確認コードを使う");
const TITLE = HtmlLocator.role("heading", { name: "多要素認証 (MFA) を無効にする" });
const INVALID_CODE = Locator.text("入力されたコードが正しくありません。");

const confirming = Effect.gen(function* () {
  const play = yield* HtmlPlay.make(
    MfaDisablingNoDeps.pipe(Component.provide(DisableMfa.toLayer(() => Effect.never))),
    { showsOpener: true },
  );
  yield* play.click(DISABLE);
  return play;
});

const submitting = Effect.gen(function* () {
  const play = yield* confirming;
  yield* play.type(CODE_INPUT, "123456");
  yield* play.click(SUBMIT_DISABLE);
  return play;
});

describe("MFA の無効化の dialog の表示", () => {
  test("題名と説明と確認コードの欄を出し、リカバリーコードへの切り替えで欄を空にして行き来する", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* confirming;
        yield* play.expect(TITLE).toExist();
        yield* play
          .expect(
            Locator.text(
              "無効にすると、ログイン時の確認コードの入力が不要になります。本人確認のため、現在の確認コードまたはリカバリーコードを入力してください。",
            ),
          )
          .toExist();
        yield* play.type(CODE_INPUT, "123");
        yield* play.click(USE_RECOVERY);
        yield* play.expect(RECOVERY_INPUT).toHaveValue("");
        yield* play.expect(CODE_INPUT).toBeAbsent();
        yield* play.type(RECOVERY_INPUT, "abc");
        yield* play.click(USE_TOTP);
        yield* play.expect(CODE_INPUT).toHaveValue("");
        yield* play.click(CANCEL);
        yield* play.expect(TITLE).toBeAbsent();
      }),
    );
  });

  test("失敗の理由を欄の下に出し、入力すると消える", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* submitting;
        play.root.send(MfaDisablingMessage.FailedDisableMfa({ failure: "InvalidCode" }));
        yield* play.expect(INVALID_CODE).toExist();
        yield* play.type(CODE_INPUT, "1");
        yield* play.expect(INVALID_CODE).toBeAbsent();
      }),
    );
  });

  test("無効化を送っている間は、入力と切り替えとキャンセルと無効にすると閉じるを押せない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* submitting;
        yield* play.expect(CODE_INPUT).toBeDisabled();
        yield* play.expect(USE_RECOVERY).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(CANCEL).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(SUBMIT_DISABLE).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(CLOSE).toBeDisabled();
      }),
    );
  });
});

describe("MFA の無効化の dialog を閉じる animation", () => {
  test("閉じる操作の後、閉じる animation が終わるまで入力を描き、終わると消す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MfaDisablingNoDeps, { showsOpener: true });
        scene.click(DISABLE).type(CODE_INPUT, "123456").click(CANCEL);
        keptWhileClosing(scene, "mfa-disabling").expect(CODE_INPUT).toHaveValue("123456");
        settledClosed(scene, "mfa-disabling").expect(CODE_INPUT).toBeAbsent();
      }),
    );
  });
});

describe("page が開くボタンを出さなくした後の MFA の無効化", () => {
  test("開くボタンは消え、開いている dialog と入力は残る", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, hideOpener } = yield* openDisablingHost(api.layer);
        yield* play.click(DISABLE);
        yield* play.type(CODE_INPUT, "123456");
        hideOpener();
        yield* play.expect(TITLE).toExist();
        yield* play.expect(CODE_INPUT).toHaveValue("123456");
        yield* play.click(SUBMIT_DISABLE);
        yield* arrived;
        expect(api.requests).toHaveLength(1);
        api.answer(0, { ok: true });
        yield* arrived;
        yield* play.expect(TITLE).toBeAbsent();
        yield* play.expect(DISABLE).toBeAbsent();
      }),
    );
  });
});
