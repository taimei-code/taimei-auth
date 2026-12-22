import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, heldSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";
import {
  DisableMfa,
  MfaDisabling,
  MfaDisablingEvents,
  MfaDisablingMessage,
  MfaDisablingNoDeps,
} from "../mfa-disabling";
import { CANCEL, CLOSE, CODE_INPUT, DISABLE, openDisablingHost, SUBMIT_DISABLE } from "./mfa-play";

const INVALID_CODE_TEXT = "入力されたコードが正しくありません。";

const clickedDisable = MfaDisablingMessage.ClickedDisable();
const requestedClose = MfaDisablingMessage.RequestedClose();
const settledClose = MfaDisablingMessage.SettledClose();
const toggled = MfaDisablingMessage.ClickedToggleCodeKind();
const submittedCode = MfaDisablingMessage.SubmittedCode();
const succeeded = MfaDisablingMessage.SucceededDisableMfa();
const updatedCode = (value: string) => MfaDisablingMessage.UpdatedCode({ value });
const failed = (failure: Parameters<typeof MfaDisablingMessage.FailedDisableMfa>[0]["failure"]) =>
  MfaDisablingMessage.FailedDisableMfa({ failure });

const disablingStory = Story.make(MfaDisablingNoDeps, { showsOpener: true });

type DisablingStory = Effect.Success<typeof disablingStory>;

const confirming = (s: DisablingStory) => s.send(clickedDisable);

const typed = (s: DisablingStory) => confirming(s).send(updatedCode("654321"));

const submitting = (s: DisablingStory) => typed(s).send(submittedCode).expectExact(DisableMfa);

const story = (body: (s: DisablingStory) => void) => runScoped(Effect.map(disablingStory, body));

const phaseOf = (s: DisablingStory) => s.model.confirmation._tag;

const draftOf = (s: DisablingStory) =>
  Option.getOrUndefined(ConfirmationDialog.contextOf(s.model.confirmation))?.draft;

const opened = Effect.gen(function* () {
  const api = heldSpaHttpClient();
  const play = yield* HtmlPlay.make(MfaDisabling.pipe(Component.provide(api.layer)), {
    showsOpener: true,
  });
  yield* play.click(DISABLE);
  return { play, api };
});

describe("MFA の無効化のコードの入力", () => {
  test("確認コードは、全角と空白とハイフンを除いて送る", async () => {
    await story((s) => {
      confirming(s)
        .send(updatedCode(" １２３-４５６ "))
        .send(submittedCode)
        .expectExact(DisableMfa.make({ code: "123456", kind: "totp" }))
        .resolve(DisableMfa, succeeded)
        .emitted(MfaDisablingEvents.Disabled());
    });
  });

  test("リカバリーコードに切り替えて送ると、ハイフンを整えたリカバリーコードとして送る", async () => {
    await story((s) => {
      confirming(s)
        .send(toggled)
        .send(updatedCode(" abcde－12345 "))
        .send(submittedCode)
        .expectExact(DisableMfa.make({ code: "abcde-12345", kind: "recovery_code" }))
        .resolve(DisableMfa, succeeded)
        .emitted(MfaDisablingEvents.Disabled());
    });
  });

  for (const [name, toggles] of [
    ["確認コード", false],
    ["リカバリーコード", true],
  ] as const) {
    test(`${name}が空のまま送ると、送らずに入力を促す文言を出して欄へ focus を移す`, async () => {
      await runOnTestHost(
        Effect.gen(function* () {
          const { play, api } = yield* opened;
          if (toggles) {
            yield* play.click("リカバリーコードを使う");
          }
          play.root.send(submittedCode);
          yield* arrived;
          yield* play
            .expect(Locator.attr("id", "mfa-disable-code-error"))
            .toHaveText(`${name}を入力してください。`);
          yield* play.expect(Locator.tag("input")).toBeFocused();
          expect(api.requests).toEqual([]);
        }),
      );
    });
  }

  test("無効化に失敗すると、コードの欄へ focus を移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, api } = yield* opened;
        yield* play.type(CODE_INPUT, "000000");
        play.root.send(submittedCode);
        yield* arrived;
        yield* play.expect(CODE_INPUT).toBeFocused(false);
        api.answer(0, { _tag: "InvalidCode" }, 400);
        yield* arrived;
        yield* play.expect(CODE_INPUT).toBeFocused();
      }),
    );
  });

  test("無効化を送っている間は、切り替えもキャンセルも受け付けない", async () => {
    await story((s) => {
      submitting(s).keepPending(DisableMfa);
      const sending = s.model;
      s.send(toggled).send(updatedCode("1")).send(requestedClose).send(settledClose);
      expect(s.model).toEqual(sending);
      s.expectExact(DisableMfa)
        .resolve(DisableMfa, succeeded)
        .emitted(MfaDisablingEvents.Disabled());
    });
  });
});

describe("MFA の無効化が通った時", () => {
  test("dialog を閉じ始め、無効にしたことを伝える", async () => {
    await story((s) => {
      submitting(s).resolve(DisableMfa, succeeded).emitted(MfaDisablingEvents.Disabled());
      expect(phaseOf(s)).toBe("Closing");
      s.send(settledClose).expectExact();
      expect(phaseOf(s)).toBe("Closed");
    });
  });
});

describe("MFA の無効化の二重の操作と、結果の持ち方", () => {
  test("無効化の二重の submit は 1 回だけ送る", async () => {
    await story((s) => {
      submitting(s)
        .keepPending(DisableMfa)
        .send(submittedCode)
        .expectExact(DisableMfa)
        .resolve(DisableMfa, succeeded)
        .emitted(MfaDisablingEvents.Disabled());
    });
  });

  test("無効化の失敗は MFA の画面どうしで同じ文言を出す", async () => {
    await story((s) => {
      submitting(s)
        .resolve(DisableMfa, failed("InvalidCode"))
        .resolve(HtmlCommand.Focus, { found: true });
      expect(draftOf(s)?.maybeRejection).toEqual(Option.some(INVALID_CODE_TEXT));
      expect(phaseOf(s)).toBe("Confirming");
    });
  });

  type Opened = Effect.Success<typeof opened>["play"];

  for (const [name, close] of [
    ["キャンセルの操作", (play: Opened) => play.click(CANCEL)],
    ["閉じる要求 (Esc と閉じるボタン)", (play: Opened) => play.click(CLOSE)],
  ] as const) {
    test(`${name}の後、閉じる animation の間に送った submit は、無効化を送らず状態を変えない`, async () => {
      await runOnTestHost(
        Effect.gen(function* () {
          const { play, api } = yield* opened;
          yield* play.type(CODE_INPUT, "654321");
          yield* close(play);
          yield* play.expect(CODE_INPUT).toBeAbsent();
          const closing = play.root.model();
          expect(closing?.confirmation._tag).toBe("Closing");
          play.root.send(submittedCode);
          yield* arrived;
          yield* play.expect(CODE_INPUT).toBeAbsent();
          expect(play.root.model()).toEqual(closing);
          expect(api.requests).toEqual([]);
        }),
      );
    });
  }

  test("閉じ終わると入力は残らず、開き直すと空の入力で始まる", async () => {
    await story((s) => {
      typed(s).send(requestedClose).send(settledClose);
      expect(JSON.stringify(s.model)).not.toContain("654321");
      s.send(clickedDisable);
      expect(draftOf(s)).toEqual({ kind: "totp", code: "", maybeRejection: Option.none() });
    });
  });

  test("無効化に成功して閉じる animation の間に開き直すと、前の結果を出し直さず、後の閉じ終わりでも出し直さない", async () => {
    await story((s) => {
      submitting(s)
        .resolve(DisableMfa, succeeded)
        .emitted(MfaDisablingEvents.Disabled())
        .send(clickedDisable)
        .expectExact();
      const reopened = s.model;
      s.send(settledClose).expectExact();
      expect(s.model).toEqual(reopened);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("二重に届いた無効化の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await story((s) => {
      submitting(s).resolve(DisableMfa, succeeded).emitted(MfaDisablingEvents.Disabled());
      const closing = s.model;
      s.send(succeeded).send(failed("Unauthorized")).send(failed("InvalidCode")).expectExact();
      expect(s.model).toEqual(closing);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("無効化が Unauthorized を受けると、ログインを求める", async () => {
    await story((s) => {
      submitting(s)
        .resolve(DisableMfa, failed("Unauthorized"))
        .emitted(MfaDisablingEvents.RequiredSignIn());
      expect(phaseOf(s)).toBe("Closing");
    });
  });
});

describe("MFA の dialog が、作り直す前の page の応答を受けない", () => {
  const submittedTwice = (api: ReturnType<typeof heldSpaHttpClient>) =>
    Effect.gen(function* () {
      const { play, reopen } = yield* openDisablingHost(api.layer);
      const send = Effect.gen(function* () {
        yield* play.click(DISABLE);
        yield* play.type(CODE_INPUT, "123456");
        yield* play.click(SUBMIT_DISABLE);
        yield* arrived;
      });
      yield* send;
      reopen();
      yield* send;
      expect(api.requests).toHaveLength(2);
      return play;
    });

  test("無効化を送った後に「戻る」「進む」でセキュリティを作り直し、新しい page で無効化を送った後に前の page の失敗の応答が届いても、新しい dialog に誤りの文言は出ない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* submittedTwice(api);
        api.answer(0, { _tag: "InvalidCode" }, 400);
        yield* arrived;
        yield* play.expect(CODE_INPUT).toBeDisabled();
        yield* play.expect(Locator.text(INVALID_CODE_TEXT)).toBeAbsent();
        yield* api.answerPending;
      }),
    );
  });

  test("同じ page で送った無効化の失敗の応答が届くと、dialog に誤りの文言が出る", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* submittedTwice(api);
        api.answer(1, { _tag: "InvalidCode" }, 400);
        yield* arrived;
        yield* play.expect(Locator.text(INVALID_CODE_TEXT)).toExist();
        yield* api.answerPending;
      }),
    );
  });
});

describe("画面を離れた後の MFA の無効化の要求", () => {
  test("無効化の途中で画面を離れても、送った無効化の要求を中断しない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openDisablingHost(api.layer);
        yield* play.click(DISABLE);
        yield* play.type(CODE_INPUT, "123456");
        yield* play.click(SUBMIT_DISABLE);
        yield* arrived;
        reopen();
        yield* play.expect(CODE_INPUT).toBeAbsent();
        yield* arrived;
        expect(api.requests[0]?.signal?.aborted).toBe(false);
        yield* api.answerPending;
      }),
    );
  });
});
