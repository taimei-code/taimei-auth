import { describe, expect, test } from "bun:test";
import { Effect, Option, Redacted } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, heldSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { recordingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import {
  ActivateMfa,
  DrawQrCode,
  EnrollMfa,
  MfaEnrollment,
  MfaEnrollmentEvents,
  MfaEnrollmentMessage,
  MfaEnrollmentNoDeps,
} from "../mfa-enrollment";
import {
  BACK,
  CLOSE,
  CODE_INPUT,
  ENABLE,
  ENROLLMENT,
  ENROLLMENT_ANSWER,
  NEXT,
  openEnrollmentHost,
  QR_STEP_TEXT,
  button,
  COPIED,
  COPY_SECRET,
  type EnrollmentPlay,
  scanningPlay,
  succeededEnroll,
  TITLE,
  submitCode,
} from "./mfa-play";
import { installClipboard, restoreClipboard } from "./fake-clipboard";

const clickedEnable = MfaEnrollmentMessage.ClickedEnable();
const requestedClose = MfaEnrollmentMessage.RequestedClose();
const settledClose = MfaEnrollmentMessage.SettledClose();
const clickedNext = MfaEnrollmentMessage.ClickedNext();
const clickedBack = MfaEnrollmentMessage.ClickedBack();
const submittedCode = MfaEnrollmentMessage.SubmittedCode();
const updatedCode = (value: string) => MfaEnrollmentMessage.UpdatedCode({ value });
const succeededActivate = MfaEnrollmentMessage.SucceededActivateMfa();
const drawn = MfaEnrollmentMessage.SucceededDrawQrCode({
  enrollmentId: ENROLLMENT.enrollmentId,
  dataUrl: Redacted.make("data:image/png;base64,AAAA"),
});
const failedEnroll = (
  failure: Parameters<typeof MfaEnrollmentMessage.FailedEnrollMfa>[0]["failure"],
) => MfaEnrollmentMessage.FailedEnrollMfa({ failure });
const failedActivate = (
  failure: Parameters<typeof MfaEnrollmentMessage.FailedActivateMfa>[0]["failure"],
) => MfaEnrollmentMessage.FailedActivateMfa({ failure });

const enrollmentStory = Story.make(MfaEnrollmentNoDeps, { showsOpener: true });

type EnrollmentStory = Effect.Success<typeof enrollmentStory>;

const starting = (s: EnrollmentStory) => s.send(clickedEnable).expectExact(EnrollMfa);

const scanning = (s: EnrollmentStory) =>
  starting(s).resolve(EnrollMfa, succeededEnroll()).resolve(DrawQrCode, drawn);

const verifying = (s: EnrollmentStory) => scanning(s).send(clickedNext);

const submitting = (s: EnrollmentStory) =>
  verifying(s).send(updatedCode("123456")).send(submittedCode).expectExact(ActivateMfa);

const showingCodes = (s: EnrollmentStory) => submitting(s).resolve(ActivateMfa, succeededActivate);

const failedOnce = (
  s: EnrollmentStory,
  failure: Parameters<typeof failedActivate>[0],
): EnrollmentStory =>
  submitting(s)
    .resolve(ActivateMfa, failedActivate(failure))
    .resolve(HtmlCommand.Focus, { found: true });

const story = (body: (s: EnrollmentStory) => void) => runScoped(Effect.map(enrollmentStory, body));

const codeOf = (s: EnrollmentStory) =>
  s.model.step._tag === "Verify" ? s.model.step.code : `not on Verify: ${s.model.step._tag}`;

const runWithClipboard = (body: Parameters<typeof runOnTestHost>[0]) => {
  installClipboard();
  return runOnTestHost(body).finally(restoreClipboard);
};

const nextThenBack = (play: EnrollmentPlay) =>
  Effect.gen(function* () {
    yield* play.click(NEXT);
    yield* play.click(BACK);
  });

describe("MFA の有効化の dialog のコピーの結果", () => {
  test("QR の段階でコピーした後に次へと戻るを押すと、コピーの結果は出ていない", async () => {
    await runWithClipboard(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(COPY_SECRET);
        yield* play.expect(COPIED).toExist();
        yield* nextThenBack(play);
        yield* play.expect(COPY_SECRET).toExist();
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });

  test("戻った後にもう一度コピーすると、前のコピーの待ちは新しい結果を消さない", async () => {
    await runWithClipboard(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(COPY_SECRET);
        yield* advanceClock(500);
        yield* nextThenBack(play);
        yield* advanceClock(500);
        yield* play.click(COPY_SECRET);
        yield* advanceClock(2001);
        yield* play.expect(COPIED).toExist();
        yield* advanceClock(1000);
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });
});

describe("MFA を有効にした後の報告", () => {
  test("dialog が見えている間に有効化が通ると、リカバリーコードを出し、閉じ始めるまで報告しない", async () => {
    await story((s) => {
      showingCodes(s);
      expect(s.model.step._tag).toBe("RecoveryCodes");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("リカバリーコードを出している dialog への閉じる要求で、有効にしたことを 1 回だけ報告する", async () => {
    for (const close of [
      (play: EnrollmentPlay) => play.click(CLOSE),
      (play: EnrollmentPlay) => play.click(button("控えたので閉じる")),
    ]) {
      await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* scanningPlay();
          yield* submitCode(play, "123456");
          play.root.send(succeededActivate);
          yield* close(play);
          yield* play.expect(TITLE).toBeAbsent();
          play.root.send(requestedClose);
          yield* play.expect(TITLE).toBeAbsent();
          expect(play.root.emitted).toEqual([MfaEnrollmentEvents.ClosedAfterEnabling()]);
        }),
      );
    }
  });

  test("有効化の途中の閉じる要求は受けず、通った後の閉じる要求で有効にしたことを報告する", async () => {
    await story((s) => {
      submitting(s).keepPending(ActivateMfa).send(requestedClose);
      expect(s.model.isOpen).toBe(true);
      s.expectExact(ActivateMfa)
        .resolve(ActivateMfa, succeededActivate)
        .send(requestedClose)
        .emitted(MfaEnrollmentEvents.ClosedAfterEnabling());
    });
  });
});

describe("再認証が要る時の導き", () => {
  test("登録が再認証を求めると、文言を出さずにログインし直しへ導く", async () => {
    await story((s) => {
      starting(s)
        .resolve(EnrollMfa, failedEnroll("ReauthenticationRequired"))
        .emitted(MfaEnrollmentEvents.RequiredReauthentication());
      expect(s.model.step._tag).toBe("Starting");
    });
  });

  test("有効化が再認証を求めると、登録内容を残したままログインし直しへ導く", async () => {
    await story((s) => {
      submitting(s)
        .resolve(ActivateMfa, failedActivate("ReauthenticationRequired"))
        .emitted(MfaEnrollmentEvents.RequiredReauthentication());
      expect(Option.isSome(s.model.maybeResumableEnrollment)).toBe(true);
      expect(s.model.isOpen).toBe(true);
    });
  });
});

describe("MFA の有効化の API との受け渡し", () => {
  test("登録の応答の secret とリカバリーコードを出し、有効化には整えた確認コードと登録の id を送る", async () => {
    const api = recordingSpaHttpClient((path) =>
      path.endsWith("/enroll")
        ? {
            enrollment_id: "enrollment-9",
            totp_uri: "otpauth://totp/taimei:me?secret=ABCDABCDABCDABCD",
            recovery_codes: ["ccccc-33333", "ddddd-44444"],
          }
        : { ok: true },
    );
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MfaEnrollment.pipe(Component.provide(api.layer)), {
          showsOpener: true,
        });
        yield* play.click(ENABLE);
        yield* arrived;
        yield* play.expect(Locator.text("ABCDABCDABCDABCD")).toExist();
        yield* submitCode(play, " １２３-４５６ ");
        yield* arrived;
        yield* play.expect(Locator.text("ccccc-33333")).toExist();
        yield* play.expect(Locator.text("ddddd-44444")).toExist();
        expect(api.sent).toEqual([
          { path: "/api/account/mfa/enroll", body: null },
          {
            path: "/api/account/mfa/activate",
            body: { code: "123456", enrollment_id: "enrollment-9" },
          },
        ]);
      }),
    );
  });

  const drawing = (totpUri: Redacted.Redacted<string>) =>
    runScoped(
      DrawQrCode.make({ enrollmentId: ENROLLMENT.enrollmentId, totpUri }).effect.pipe(
        Effect.provide(DrawQrCode.layer),
      ),
    );

  test("QR コードは、登録の応答の totp_uri を幅 192 px の画像にしたものになる", async () => {
    await story((s) => {
      starting(s)
        .resolve(EnrollMfa, succeededEnroll())
        .expectExact(
          DrawQrCode.make({
            enrollmentId: ENROLLMENT.enrollmentId,
            totpUri: ENROLLMENT.totpUri,
          }),
        )
        .resolve(DrawQrCode, drawn);
    });
    const { toDataURL } = await import("qrcode");
    const message = await drawing(ENROLLMENT.totpUri);
    expect(
      message._tag === "SucceededDrawQrCode" ? Redacted.value(message.dataUrl) : message._tag,
    ).toBe(await toDataURL(Redacted.value(ENROLLMENT.totpUri), { width: 192, margin: 1 }));
    expect(message).toMatchObject({ enrollmentId: ENROLLMENT.enrollmentId });
  });

  test("totp_uri が QR コードに収まらない時は、QR コードを表示できない状態になる", async () => {
    const message = await drawing(Redacted.make(`otpauth://totp/me?secret=${"A".repeat(10_000)}`));
    expect(message).toEqual(
      MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
    );
  });
});

describe("MFA の有効化の確認コードの入力", () => {
  test("整えると空になるコードは送らず、入力を促す文言を出して確認コードの欄へ focus を移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* submitCode(play, " - ");
        yield* play.expect(Locator.text("確認コードを入力してください。")).toExist();
        yield* play.expect(CODE_INPUT).toBeFocused();
        yield* play.expect(CODE_INPUT).toBeDisabled(false);
      }),
    );
  });

  test("有効化に失敗すると、確認コードの欄へ focus を移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* submitCode(play, "000000");
        yield* play.expect(CODE_INPUT).toBeFocused(false);
        play.root.send(failedActivate("InvalidCode"));
        yield* play.expect(CODE_INPUT).toBeFocused();
      }),
    );
  });

  test("有効化を送っている間は、戻る操作も入力の変更も受け付けない", async () => {
    await story((s) => {
      submitting(s).keepPending(ActivateMfa).send(clickedBack).send(updatedCode("000000"));
      expect(codeOf(s)).toBe("123456");
      s.expectExact(ActivateMfa).resolve(ActivateMfa, succeededActivate);
    });
  });

  test("次へ進むたびに、確認コードの欄は空から始まる", async () => {
    await story((s) => {
      verifying(s).send(updatedCode("123456")).send(clickedBack).send(clickedNext);
      expect(codeOf(s)).toBe("");
    });
  });
});

describe("MFA の有効化の dialog を閉じる・開き直す", () => {
  test("登録の応答を待つ間と有効化を送っている間は、dialog を閉じられない", async () => {
    await story((s) => {
      starting(s).keepPending(EnrollMfa).send(requestedClose);
      expect(s.model.isOpen).toBe(true);
      s.expectExact(EnrollMfa).resolve(EnrollMfa, succeededEnroll()).resolve(DrawQrCode, drawn);
      s.send(clickedNext).send(updatedCode("123456")).send(submittedCode);
      s.keepPending(ActivateMfa).send(requestedClose);
      expect(s.model.isOpen).toBe(true);
      s.expectExact(ActivateMfa).resolve(ActivateMfa, succeededActivate);
    });
    await story((s) => {
      verifying(s).send(requestedClose);
      expect(s.model.isOpen).toBe(false);
    });
  });

  test("確認コードが違って閉じた後は、開き直すと同じ登録の QR の段階から続き、登録をやり直さない", async () => {
    await story((s) => {
      failedOnce(s, "InvalidCode").send(requestedClose).send(settledClose).send(clickedEnable);
      expect(s.model.step._tag).toBe("Scan");
      expect(s.model.isOpen).toBe(true);
      s.expectExact();
    });
  });

  test("登録情報が更新された失敗の後は、戻ると前の QR の段階が出て、開き直すと登録をやり直す", async () => {
    await story((s) => {
      failedOnce(s, "EnrollmentChanged").send(clickedBack);
      expect(s.model.step._tag).toBe("Scan");
      s.send(requestedClose).send(clickedEnable).expectExact(EnrollMfa);
      expect(s.model.step._tag).toBe("Starting");
      s.resolve(EnrollMfa, succeededEnroll()).resolve(DrawQrCode, drawn);
    });
  });

  test("「控えたので閉じる」を押すと有効にしたことを伝え、閉じ終わるとリカバリーコードを手放す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* submitCode(play, "123456");
        play.root.send(succeededActivate);
        yield* play.click(button("控えたので閉じる"));
        expect(play.root.emitted).toEqual([MfaEnrollmentEvents.ClosedAfterEnabling()]);
        expect(play.root.model()?.step._tag).toBe("RecoveryCodes");
        play.root.send(settledClose);
        yield* play.expect(ENABLE).toExist();
        expect(play.root.model()?.step._tag).toBe("Starting");
      }),
    );
  });

  test("閉じた後に開き直してから届いた閉じ終わりの知らせは、何も変えない", async () => {
    await story((s) => {
      showingCodes(s);
      const open = s.model;
      s.send(settledClose).expectExact();
      expect(s.model).toEqual(open);
    });
    await story((s) => {
      scanning(s).send(requestedClose).send(clickedEnable);
      const reopened = s.model;
      s.send(settledClose).expectExact();
      expect(s.model).toEqual(reopened);
    });
    await story((s) => {
      showingCodes(s)
        .send(requestedClose)
        .emitted(MfaEnrollmentEvents.ClosedAfterEnabling())
        .send(clickedEnable)
        .expectExact(EnrollMfa);
      const reopened = s.model;
      s.keepPending(EnrollMfa).send(settledClose);
      expect(s.model).toEqual(reopened);
      s.expectExact(EnrollMfa).resolve(EnrollMfa, succeededEnroll()).resolve(DrawQrCode, drawn);
    });
  });

  test("閉じ始めた後に届いた操作は、何も変えず、何も送らない", async () => {
    const operations = [clickedNext, clickedBack, updatedCode("9"), submittedCode, requestedClose];
    for (const at of [scanning, verifying]) {
      await story((s) => {
        at(s).send(requestedClose);
        const closing = s.model;
        for (const operation of operations) {
          s.send(operation).expectExact();
        }
        expect(s.model).toEqual(closing);
        expect(s.current.emitted).toEqual([]);
      });
    }
  });

  test("二重に届いた登録と有効化の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await story((s) => {
      showingCodes(s)
        .send(requestedClose)
        .emitted(MfaEnrollmentEvents.ClosedAfterEnabling())
        .send(settledClose);
      const closed = s.model;
      s.send(succeededEnroll()).send(failedEnroll("Unauthorized")).expectExact();
      expect(s.model).toEqual(closed);
    });
    await story((s) => {
      scanning(s);
      const scanned = s.model;
      s.send(succeededEnroll()).send(failedEnroll("Unauthorized")).expectExact();
      expect(s.model).toEqual(scanned);
    });
    await story((s) => {
      showingCodes(s);
      const activated = s.model;
      s.send(succeededActivate).send(failedActivate("Unauthorized")).expectExact();
      expect(s.model).toEqual(activated);
      expect(s.current.emitted).toEqual([]);
    });
  });
});

describe("ログインが切れた時の導き", () => {
  test("登録と有効化がログインを求めると、ログイン画面へ導く", async () => {
    await story((s) => {
      starting(s)
        .resolve(EnrollMfa, failedEnroll("Unauthorized"))
        .emitted(MfaEnrollmentEvents.RequiredSignIn());
    });
    await story((s) => {
      submitting(s)
        .resolve(ActivateMfa, failedActivate("Unauthorized"))
        .emitted(MfaEnrollmentEvents.RequiredSignIn());
    });
  });
});

describe("MFA の有効化の二重の操作と、結果の持ち方", () => {
  test("有効化の二重の submit は有効化を 1 回だけ送り、空白を除いたコードを送る", async () => {
    await story((s) => {
      verifying(s)
        .send(updatedCode("123 456"))
        .send(submittedCode)
        .expectExact(ActivateMfa.make({ code: "123456", enrollmentId: ENROLLMENT.enrollmentId }))
        .keepPending(ActivateMfa)
        .send(submittedCode)
        .expectExact(ActivateMfa)
        .resolve(ActivateMfa, succeededActivate);
    });
  });

  test("開く操作の二重の click では登録を 1 回だけ送る", async () => {
    await story((s) => {
      starting(s)
        .keepPending(EnrollMfa)
        .send(clickedEnable)
        .expectExact(EnrollMfa)
        .resolve(EnrollMfa, failedEnroll("Unexpected"));
    });
  });

  test("古い有効化の応答は、今の段を変えない", async () => {
    await story((s) => {
      failedOnce(s, "InvalidCode");
      const rejected = s.model;
      s.send(succeededActivate).expectExact();
      expect(s.model).toEqual(rejected);
    });
  });

  test("リカバリーコードは Model の中で伏せたまま持つ", async () => {
    await story((s) => {
      submitting(s);
      expect(String(s.model.maybeResumableEnrollment)).not.toContain("JBSWY3DPEHPK3PXP");
      expect(JSON.stringify(s.model)).not.toContain("aaaaa-11111");
      s.resolve(ActivateMfa, succeededActivate);
      expect(JSON.stringify(s.model)).not.toContain("aaaaa-11111");
    });
  });
});

describe("登録の失敗と QR コード", () => {
  test("登録が拒まれると、MFA の画面どうしで同じ文言を dialog に出す", async () => {
    await story((s) => {
      starting(s).resolve(EnrollMfa, failedEnroll("AlreadyEnabled"));
      expect(s.model.step).toEqual({
        _tag: "Failed",
        message: "多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。",
      });
    });
  });

  test("登録の後に QR を描き、描けなければ描けなかった状態にする", async () => {
    await story((s) => {
      starting(s)
        .resolve(EnrollMfa, succeededEnroll())
        .resolve(
          DrawQrCode,
          MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
        );
      expect(s.model.step._tag).toBe("Scan");
      expect(s.model.qrCode._tag).toBe("Unavailable");
    });
  });

  test("QR を描けたら、その画像を伏せたまま持つ", async () => {
    await story((s) => {
      scanning(s);
      expect(s.model.qrCode._tag).toBe("Drawn");
      expect(JSON.stringify(s.model.qrCode)).not.toContain("base64");
    });
  });
});

describe("MFA の dialog が、作り直す前の page の応答を受けない", () => {
  const requestedTwice = (api: ReturnType<typeof heldSpaHttpClient>) =>
    Effect.gen(function* () {
      const { play, reopen } = yield* openEnrollmentHost(api.layer);
      yield* play.click(ENABLE);
      yield* arrived;
      reopen();
      yield* play.click(ENABLE);
      yield* arrived;
      expect(api.requests).toHaveLength(2);
      return play;
    });

  test("有効化の要求の後に「戻る」「進む」でセキュリティを作り直し、新しい page で有効化を要求した後に前の page の応答が届いても、新しい dialog は QR コードの段に進まない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* requestedTwice(api);
        api.answer(0, ENROLLMENT_ANSWER);
        yield* arrived;
        yield* play.expect(Locator.text("読み込み中…")).toExist();
        yield* play.expect(Locator.text(QR_STEP_TEXT)).toBeAbsent();
        yield* api.answerPending;
      }),
    );
  });

  test("同じ page で要求した有効化の応答が届くと、dialog は QR コードの段に進む", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* requestedTwice(api);
        api.answer(1, ENROLLMENT_ANSWER);
        yield* arrived;
        yield* play.expect(Locator.text(QR_STEP_TEXT)).toExist();
        yield* api.answerPending;
      }),
    );
  });
});

describe("画面を離れた後の MFA の有効化の要求", () => {
  test("登録の途中で画面を離れても、送った登録の要求を中断しない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openEnrollmentHost(api.layer);
        yield* play.click(ENABLE);
        yield* arrived;
        reopen();
        yield* play.expect(CLOSE).toBeAbsent();
        yield* arrived;
        expect(api.requests[0]?.signal?.aborted).toBe(false);
        yield* api.answerPending;
      }),
    );
  });

  test("有効化の途中で画面を離れても、送った有効化の要求を中断しない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openEnrollmentHost(api.layer);
        yield* play.click(ENABLE);
        yield* arrived;
        api.answer(0, ENROLLMENT_ANSWER);
        yield* arrived;
        yield* submitCode(play, "123456");
        yield* arrived;
        reopen();
        yield* play.expect(CLOSE).toBeAbsent();
        yield* arrived;
        expect(api.requests.map(({ path }) => path)).toEqual([
          "/api/account/mfa/enroll",
          "/api/account/mfa/activate",
        ]);
        expect(api.requests[1]?.signal?.aborted).toBe(false);
        yield* api.answerPending;
      }),
    );
  });
});
