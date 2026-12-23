import { afterAll, describe, expect, test } from "bun:test";
import { Effect, Redacted } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, runHoldingSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { keptWhileClosing, settledClosed } from "../../shared/__tests__/settled-dialog";
import {
  ActivateMfa,
  DrawQrCode,
  EnrollMfa,
  MfaEnrollmentEvents,
  MfaEnrollmentMessage,
  MfaEnrollmentNoDeps,
} from "../mfa-enrollment";
import {
  BACK,
  CLOSE,
  CLOSE_AFTER_SAVING,
  CODE_INPUT,
  ENABLE,
  ENROLLMENT,
  ENROLLMENT_ANSWER,
  NEXT,
  NOT_COPIED,
  QR_STEP_TEXT,
  SECRET,
  SUBMIT_ENABLE,
  COPIED,
  COPY_CODES,
  COPY_SECRET,
  TITLE,
  submitCode,
} from "../../shared/__tests__/mfa-screen";
import {
  openEnrollmentHost,
  type EnrollmentPlay,
  scanningPlay,
  startingPlay,
  succeededEnroll,
  openSilentEnrollment,
} from "./mfa-play";
import {
  installClipboard,
  recordingClipboard,
  restoreClipboard,
} from "../../shared/__tests__/fake-clipboard";

const QR_ALT = HtmlLocator.role("img", { name: "認証アプリで読み取る QR コード" });
const QR_UNAVAILABLE = Locator.text(
  "QR コードを表示できませんでした。下の secret を認証アプリに手入力してください。",
);
const DESCRIPTION = Locator.text(
  "認証アプリを登録すると、ログイン時に確認コードの入力を求めます。",
);
const EMPTY_CODE = Locator.text("確認コードを入力してください。");

const activate = (play: EnrollmentPlay) =>
  Effect.gen(function* () {
    yield* submitCode(play, "123456");
    play.root.send(MfaEnrollmentMessage.SucceededActivateMfa());
  });

const nextThenBack = (play: EnrollmentPlay) =>
  Effect.gen(function* () {
    yield* play.click(NEXT);
    yield* play.click(BACK);
  });

describe("MFA の有効化の dialog の表示", () => {
  test("登録の応答を待つ間は、題名と説明と読み込み中を出し、閉じるを押せない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* openSilentEnrollment;
        yield* play.expect(TITLE).toBeAbsent();
        yield* play.click(ENABLE);
        yield* play.expect(TITLE).toExist();
        yield* play.expect(DESCRIPTION).toExist();
        yield* play.expect(HtmlLocator.role("status")).toHaveText("読み込み中…");
        yield* play.expect(CLOSE).toBeDisabled();
      }),
    );
  });

  test("登録に失敗すると、失敗の理由を alert で出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* startingPlay;
        play.root.send(MfaEnrollmentMessage.FailedEnrollMfa({ failure: "AlreadyEnabled" }));
        yield* play
          .expect(HtmlLocator.role("alert"))
          .toHaveText("多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。");
        yield* play.expect(CLOSE).toHaveAttributes(ENABLED);
        yield* play.click(CLOSE);
        yield* play.expect(TITLE).toBeAbsent();
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("QR の段階では、描けた QR コードと secret とコピーのボタンを出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        play.root.send(
          MfaEnrollmentMessage.SucceededDrawQrCode({
            enrollmentId: ENROLLMENT.enrollmentId,
            dataUrl: Redacted.make("data:image/png;base64,QR"),
          }),
        );
        yield* play.expect(QR_ALT).toHaveAttribute("src", "data:image/png;base64,QR");
        yield* play.expect(Locator.text(SECRET)).toExist();
        yield* play.expect(COPY_SECRET).toExist();
      }),
    );
  });

  test("QR コードを描けない時は、secret を手入力する案内を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        play.root.send(
          MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
        );
        yield* play.expect(QR_UNAVAILABLE).toExist();
        yield* play.expect(QR_ALT).toBeAbsent();
      }),
    );
  });

  test("別の登録の QR コードの結果は出さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        play.root.send(
          MfaEnrollmentMessage.SucceededDrawQrCode({
            enrollmentId: "enrollment-0",
            dataUrl: Redacted.make("data:image/png;base64,OLD"),
          }),
        );
        yield* play.expect(QR_ALT).toBeAbsent();
        play.root.send(MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId: "enrollment-0" }));
        yield* play.expect(QR_UNAVAILABLE).toBeAbsent();
      }),
    );
  });

  test("totp_uri に secret が無い時と URL でない時は、「—」を出してコピーのボタンを出さない", async () => {
    for (const totpUri of ["otpauth://totp/taimei:me", "not a url"]) {
      await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* scanningPlay(Redacted.make(totpUri));
          yield* play.expect(Locator.className("space-y-2")).toHaveText(`${QR_STEP_TEXT}—`);
          yield* play.expect(COPY_SECRET).toBeAbsent();
        }),
      );
    }
  });

  test("空のまま送った後は入力を促す文言を出し、入力すると消える", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(NEXT);
        yield* play.click(SUBMIT_ENABLE);
        yield* play.expect(EMPTY_CODE).toExist();
        yield* play.type(CODE_INPUT, "1");
        yield* play.expect(EMPTY_CODE).toBeAbsent();
      }),
    );
  });

  test("有効化を送っている間は、入力と戻ると有効にすると閉じるを押せない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* submitCode(play, "123456");
        yield* play.expect(CODE_INPUT).toBeDisabled();
        yield* play.expect(BACK).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(SUBMIT_ENABLE).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(CLOSE).toBeDisabled();
      }),
    );
  });

  test("有効化の後は、保管の説明と注意と、全てのリカバリーコードの一覧を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* activate(play);
        yield* play
          .expect(Locator.text("リカバリーコードを安全な場所に保管してください。"))
          .toExist();
        yield* play.expect(DESCRIPTION).toBeAbsent();
        yield* play
          .expect(
            Locator.text(
              "このダイアログを閉じると再表示できません。認証アプリを使えなくなった時の唯一の ログイン手段なので、必ず控えてから閉じてください。",
            ),
          )
          .toExist();
        yield* play.expect(HtmlLocator.role("list")).toHaveText("aaaaa-11111bbbbb-22222");
        yield* play.expect(CLOSE_AFTER_SAVING).toExist();
      }),
    );
  });

  describe("コピーする文字列", () => {
    afterAll(restoreClipboard);

    test("「リカバリーコードをコピー」は、全てのコードを改行で区切った文字列をコピーする", async () => {
      const written = recordingClipboard();
      await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* scanningPlay();
          yield* play.click(COPY_SECRET);
          yield* activate(play);
          yield* play.click(COPY_CODES);
          expect(written).toEqual([SECRET, "aaaaa-11111\nbbbbb-22222"]);
        }),
      );
    });
  });
});

describe("MFA の有効化の dialog を閉じる animation", () => {
  test("dialog を閉じる操作の後、閉じる animation が終わるまで中身を描き、終わると消す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MfaEnrollmentNoDeps, { showsOpener: true });
        const code = Locator.text("aaaaa-11111");
        scene
          .click(ENABLE)
          .resolve(EnrollMfa, succeededEnroll())
          .resolve(
            DrawQrCode,
            MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
          )
          .click(NEXT)
          .type(CODE_INPUT, "123456")
          .submit(CODE_INPUT)
          .resolve(ActivateMfa, MfaEnrollmentMessage.SucceededActivateMfa())
          .click(CLOSE_AFTER_SAVING)
          .emitted(MfaEnrollmentEvents.ClosedAfterEnabling());
        keptWhileClosing(scene, "mfa-enrollment").expect(code).toExist();
        settledClosed(scene, "mfa-enrollment").expect(code).toBeAbsent();
      }),
    );
  });
});

describe("page が開くボタンを出さなくした後の MFA の有効化", () => {
  test("開くボタンは消え、開いている dialog とリカバリーコードとコピーのボタンは残る", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, hideOpener } = yield* openEnrollmentHost(api.layer);
        yield* play.click(ENABLE);
        yield* arrived;
        api.answer(0, ENROLLMENT_ANSWER);
        yield* arrived;
        yield* play.click(NEXT);
        yield* play.type(CODE_INPUT, "123456");
        yield* play.click(SUBMIT_ENABLE);
        yield* arrived;
        api.answer(1, { ok: true });
        yield* arrived;
        hideOpener();
        yield* play.expect(TITLE).toExist();
        yield* play.expect(Locator.text("aaaaa-11111")).toExist();
        yield* play.expect(COPY_CODES).toExist();
        yield* play.click(CLOSE_AFTER_SAVING);
        yield* play.expect(TITLE).toBeAbsent();
        yield* play.expect(ENABLE).toBeAbsent();
      }),
    );
  });
});

describe("MFA の有効化の dialog のコピーの結果の表示", () => {
  afterAll(restoreClipboard);

  const succeeding = () => Promise.resolve();
  const failing = () => Promise.reject(new Error("denied"));

  const run = (writes: () => Promise<void>, body: Parameters<typeof runOnTestHost>[0]) => {
    installClipboard(writes);
    return runOnTestHost(body);
  };

  test("QR の段階でコピーに失敗した後に次へと戻るを押すと、「コピーできませんでした」が出ていない", async () => {
    await run(
      failing,
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(COPY_SECRET);
        yield* play.expect(NOT_COPIED).toExist();
        yield* advanceClock(1000);
        yield* nextThenBack(play);
        yield* play.expect(COPY_SECRET).toExist();
        yield* play.expect(NOT_COPIED).toBeAbsent();
      }),
    );
  });

  test("QR の段階でコピーに成功した後に有効化が通ると、リカバリーコードの段階に「コピーしました」が出ていない", async () => {
    await run(
      succeeding,
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(COPY_SECRET);
        yield* advanceClock(1000);
        yield* activate(play);
        yield* play.expect(COPY_CODES).toExist();
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });

  test("リカバリーコードの段階でコピーした後に閉じて開き直すと、読み込み中と QR の段階に「コピーしました」が出ていない", async () => {
    await run(
      succeeding,
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* activate(play);
        yield* play.click(COPY_CODES);
        yield* play.expect(COPIED).toExist();
        yield* advanceClock(1000);
        yield* play.click(CLOSE_AFTER_SAVING);
        yield* play.click(ENABLE);
        yield* play.expect(Locator.text("読み込み中…")).toExist();
        yield* play.expect(COPIED).toBeAbsent();
        play.root.send(succeededEnroll());
        yield* play.expect(COPY_SECRET).toExist();
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });

  const staysJustUnderThreeSeconds = (result: typeof COPIED) =>
    Effect.gen(function* () {
      const play = yield* scanningPlay();
      yield* play.click(COPY_SECRET);
      yield* advanceClock(2999);
      yield* play.expect(result).toExist();
      yield* advanceClock(2);
      yield* play.expect(result).toBeAbsent();
    });

  test("コピーから 3 秒たつ直前は「コピーしました」が出ていて、3 秒たった直後は出ていない", async () => {
    await run(succeeding, staysJustUnderThreeSeconds(COPIED));
  });

  test("コピーに失敗してから 3 秒たつ直前は「コピーできませんでした」が出ていて、3 秒たった直後は出ていない", async () => {
    await run(failing, staysJustUnderThreeSeconds(NOT_COPIED));
  });

  test("閉じて開き直した QR の段階でもう一度コピーすると、1 回目から 3 秒たっても出ていて、2 回目から 3 秒たつと消える", async () => {
    await run(
      succeeding,
      Effect.gen(function* () {
        const play = yield* scanningPlay();
        yield* play.click(COPY_SECRET);
        yield* advanceClock(500);
        yield* play.click(CLOSE);
        yield* play.click(ENABLE);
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
