import { afterEach, describe, expect, test } from "bun:test";
import { DateTime, Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { installClipboard, restoreClipboard } from "../../shared/__tests__/fake-clipboard";
import {
  BACK,
  button,
  CLOSE,
  CLOSE_AFTER_SAVING,
  CODE_INPUT,
  COPIED,
  COPY_CODES,
  COPY_SECRET,
  DISABLE,
  ENABLE,
  NEXT,
  NOT_COPIED,
  QR_STEP_TEXT,
  TITLE,
} from "../../shared/__tests__/mfa-screen";
import { MfaDisabling, MfaDisablingEvents } from "../../mfa/mfa-disabling";
import { MfaEnrollment, MfaEnrollmentEvents } from "../../mfa/mfa-enrollment";
import {
  installPasskeyBrowser,
  uninstallPasskeyBrowser,
} from "../../shared/__tests__/passkey-browser";
import { PasskeyList } from "../../passkey/passkey-settings";
import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { PageEvents } from "../page-contracts";
import { LoadSecuritySettings, SecurityMessage, SecurityNoDeps } from "../pages/Security";
import {
  activate,
  DELETE_PASSKEY,
  deletePasskey,
  ENROLL,
  openScanStep,
  onSecurityPage,
  PASSKEY_ANSWER,
  REGISTER_PASSKEY,
  REGISTRATION_OPTIONS_PATH,
  remainingText,
  securityApi,
  type SecurityPlay,
  STATUS,
  statusAnswer,
} from "./security-play";

type Loaded = Parameters<typeof SecurityMessage.SucceededLoadSecuritySettings>[0];

const DISABLED: Loaded["mfa"] = { _tag: "Disabled" };
const enabled = (recoveryCodesRemaining: number): Loaded["mfa"] => ({
  _tag: "Enabled",
  recoveryCodesRemaining,
});

const USED = {
  id: "passkey-1",
  createdAt: DateTime.makeUnsafe("2026-03-04T03:00:00.000Z"),
  maybeLastUsedAt: Option.some(DateTime.makeUnsafe("2026-05-06T03:00:00.000Z")),
  providerName: "パスキー",
};

const UNUSED = { ...USED, maybeLastUsedAt: Option.none() };

const shown = (passkeys: ReadonlyArray<typeof USED | typeof UNUSED>, registrable: boolean) =>
  PasskeyList.Shown({ passkeys, registrable });

const EMPTY = shown([], true);

const opened = HtmlScene.make(SecurityNoDeps, {});

const scene = (body: (s: Effect.Success<typeof opened>) => void) =>
  runScoped(Effect.map(opened, body));

const loadedScene = (
  mfa: Loaded["mfa"],
  body: (s: Effect.Success<typeof opened>) => void,
  passkeyList: PasskeyList = EMPTY,
) =>
  scene((s) => {
    s.resolve(
      LoadSecuritySettings,
      SecurityMessage.SucceededLoadSecuritySettings({
        mfa,
        passkeyList,
        maybeTexts: Option.none(),
      }),
    );
    body(s);
  });

const failedScene = (
  failure: "Unexpected" | "TimedOut",
  body: (s: Effect.Success<typeof opened>) => void,
) =>
  scene((s) => {
    s.resolve(
      LoadSecuritySettings,
      SecurityMessage.FailedLoadSecuritySettings({ failure, maybeTexts: Option.none() }),
    );
    body(s);
  });

const playedWith = <E>(
  mfa: Loaded["mfa"],
  passkeyList: PasskeyList,
  body: (play: Effect.Success<ReturnType<typeof playOf>>) => Effect.Effect<void, E>,
) => runOnTestHost(Effect.flatMap(playOf(mfa, passkeyList), body));

const playOf = (mfa: Loaded["mfa"], passkeyList: PasskeyList) =>
  HtmlPlay.make(
    SecurityNoDeps.pipe(
      Component.provide(
        LoadSecuritySettings.toLayer(() =>
          Effect.succeed(
            SecurityMessage.SucceededLoadSecuritySettings({
              mfa,
              passkeyList,
              maybeTexts: Option.none(),
            }),
          ),
        ),
      ),
      Component.provide(securityApi().layer),
    ),
    {},
  );

const HEADING = HtmlLocator.role("heading", { name: "セキュリティ" });
const STATUS_ROLE = HtmlLocator.role("status");
const ALERT = HtmlLocator.role("alert");
const FEW_CODES =
  "リカバリーコードの残りが少なくなっています。使い切ると、認証アプリを失った時にログインできなくなります (再発行の導線はありません)。";
const NO_CODES =
  "リカバリーコードを使い切りました。認証アプリを使えなくなるとログインできなくなります (再発行の導線はありません)。";

const exact = (text: string) => Locator.text(text, { exact: true });

describe("セキュリティの画面", () => {
  test("「有効にする」を押すと MFA の有効化の dialog を開き、登録の応答を待つ間は読み込み中を出す", async () => {
    const api = securityApi();
    api.hold(ENROLL);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* play.expect(TITLE).toExist();
        yield* play
          .expect(Locator.inside(HtmlLocator.role("dialog"), STATUS_ROLE))
          .toHaveText("読み込み中…");
      }),
    );
  });

  test("状態を読む間は status を出す", async () => {
    await scene((s) => {
      s.expect(HEADING).toExist().expect(STATUS_ROLE).toExist();
      s.resolve(
        LoadSecuritySettings,
        SecurityMessage.FailedLoadSecuritySettings({
          failure: "Unexpected",
          maybeTexts: Option.none(),
        }),
      );
      s.expect(STATUS_ROLE).toBeAbsent();
    });
  });

  test("状態の取得に失敗すると、取得できなかった旨を alert で出す", async () => {
    await failedScene("Unexpected", (s) => {
      s.expect(ALERT).toHaveText("多要素認証 (MFA) の設定状態を取得できませんでした。");
    });
  });

  test("無効なら「無効」と有効にするボタンを出し、残数を出さない", async () => {
    await playedWith(DISABLED, EMPTY, (play) =>
      Effect.gen(function* () {
        yield* play.expect(exact("無効")).toExist();
        yield* play.expect(ENABLE).toExist();
        yield* play.expect(Locator.text("リカバリーコードの残り")).toBeAbsent();
        yield* play.expect(Locator.text("実装予定")).toBeAbsent();
      }),
    );
  });

  test("有効なら「有効」と残数と無効にするボタンを出し、残りが少なければ注意を出す", async () => {
    await playedWith(enabled(2), EMPTY, (play) =>
      Effect.gen(function* () {
        yield* play.expect(exact("有効")).toExist();
        yield* play.expect(remainingText(2)).toExist();
        yield* play.expect(DISABLE).toExist();
        yield* play.expect(exact(FEW_CODES)).toExist();
      }),
    );
  });

  test("見出しに説明を添え、MFA の行の後にパスキーの行を並べる", async () => {
    await playedWith(DISABLED, EMPTY, (play) =>
      Effect.gen(function* () {
        yield* play.expect(exact("認証方法とセキュリティ設定")).toExist();
        yield* play
          .expect(Locator.and(Locator.tag("ul"), Locator.attr("role", "list")))
          .toHaveText(/^多要素認証 \(MFA\).*パスキー/s);
        yield* play
          .expect(HtmlLocator.role("heading", { name: "多要素認証 (MFA)" }))
          .toHaveAttribute("id", "mfa-title");
        yield* play
          .expect(exact("認証アプリ (TOTP) を登録すると、ログイン時に確認コードの入力を求めます"))
          .toExist();
      }),
    );
  });

  test("状態を読む間の status は「読み込み中…」と読み上げる", async () => {
    await scene((s) => {
      s.expect(STATUS_ROLE).toHaveText("読み込み中…");
      s.resolve(
        LoadSecuritySettings,
        SecurityMessage.FailedLoadSecuritySettings({
          failure: "Unexpected",
          maybeTexts: Option.none(),
        }),
      );
    });
  });

  test("状態の取得が時間切れで終わると、時間切れで取得できなかった旨を alert で出す", async () => {
    await failedScene("TimedOut", (s) => {
      s.expect(ALERT).toHaveText(
        "多要素認証 (MFA) の設定状態を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
      );
    });
  });

  test("リカバリーコードの残りが 4 個なら注意を出さず、3 個なら少ない旨を、0 個なら使い切った旨を出す", async () => {
    await loadedScene(enabled(4), (s) => {
      s.expect(exact(FEW_CODES)).toBeAbsent().expect(exact(NO_CODES)).toBeAbsent();
    });
    await loadedScene(enabled(3), (s) => {
      s.expect(exact(FEW_CODES)).toExist().expect(exact(NO_CODES)).toBeAbsent();
    });
    await loadedScene(enabled(0), (s) => {
      s.expect(exact(FEW_CODES)).toBeAbsent().expect(exact(NO_CODES)).toExist();
    });
  });

  test("「有効」は塗りつぶした badge で、「無効」は控えめな badge で出す", async () => {
    await loadedScene(enabled(8), (s) => {
      s.expect(exact("有効")).toHaveAttribute("class", /(^| )bg-primary( |$)/);
    });
    await loadedScene(DISABLED, (s) => {
      s.expect(exact("無効")).toHaveAttribute("class", /(^| )bg-secondary( |$)/);
    });
  });

  test("有効なら「有効にする」を、無効なら「無効にする」を出さない", async () => {
    await playedWith(enabled(8), EMPTY, (play) => play.expect(ENABLE).toBeAbsent());
    await playedWith(DISABLED, EMPTY, (play) => play.expect(DISABLE).toBeAbsent());
  });

  describe("パスキーの行", () => {
    afterEach(uninstallPasskeyBrowser);

    test("登録できる 0 本の時は、無いことと「登録する」を出す", async () => {
      await playedWith(DISABLED, EMPTY, (play) =>
        Effect.gen(function* () {
          yield* play.expect(exact("登録したパスキーはありません")).toExist();
          yield* play.expect(REGISTER_PASSKEY).toExist();
        }),
      );
    });

    test("MFA が有効でも、登録できれば「登録する」を出し、押すと確認コードを求めずに登録を始める", async () => {
      installPasskeyBrowser(() => new Promise(() => {}));
      const api = securityApi({ mfa: 8, passkeys: [PASSKEY_ANSWER] });
      api.hold(REGISTRATION_OPTIONS_PATH);
      await onSecurityPage(api, ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(REGISTER_PASSKEY).toHaveAttributes(ENABLED);
          yield* play.click(REGISTER_PASSKEY);
          yield* arrived;
          expect(api.countOf(REGISTRATION_OPTIONS_PATH)).toBe(1);
          yield* play.expect(CODE_INPUT).toBeAbsent();
          yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent();
        }),
      );
    });

    test("一覧の各項目に登録日と最後に使った日を出し、使っていないパスキーは最後に使った日を「未使用」と出す", async () => {
      const unused = {
        ...UNUSED,
        id: "passkey-unused",
        createdAt: DateTime.makeUnsafe("2026-07-08T12:00:00.000Z"),
      };
      await playedWith(DISABLED, shown([USED, unused], true), (play) =>
        Effect.gen(function* () {
          yield* play.expect(exact("登録日 2026/03/04")).toExist();
          yield* play.expect(exact("最後に使った日 2026/05/06")).toExist();
          yield* play.expect(exact("登録日 2026/07/08")).toExist();
          yield* play.expect(exact("最後に使った日 未使用")).toExist();
        }),
      );
    });

    test("使っていないパスキーは最後に使った日を「未使用」と出す", async () => {
      await playedWith(DISABLED, shown([UNUSED], false), (play) =>
        Effect.gen(function* () {
          yield* play.expect(exact("最後に使った日 未使用")).toExist();
          yield* play.expect(REGISTER_PASSKEY).toBeAbsent();
        }),
      );
    });

    const LIMIT_NOTICE = exact(
      "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。",
    );

    const listing = (count: number, registrable: boolean) =>
      shown(
        Array.from({ length: count }, (_, index) => ({ ...USED, id: `passkey-${index}` })),
        registrable,
      );

    test("10 本ある時は「登録する」を押せず、理由と削除を促す文言を出して「登録する」の説明に結ぶ", async () => {
      await playedWith(DISABLED, listing(10, true), (play) =>
        Effect.gen(function* () {
          yield* play.expect(REGISTER_PASSKEY).toHaveAttributes({
            "aria-disabled": "true",
            "aria-describedby": "passkey-limit-notice",
          });
          yield* play.expect(LIMIT_NOTICE).toHaveAttribute("id", "passkey-limit-notice");
        }),
      );
    });

    test("9 本の時は「登録する」を押せ、上限の文言を出さない", async () => {
      await playedWith(DISABLED, listing(9, true), (play) =>
        Effect.gen(function* () {
          yield* play.expect(REGISTER_PASSKEY).toHaveAttributes(ENABLED);
          yield* play.expect(LIMIT_NOTICE).toBeAbsent();
        }),
      );
    });

    test("10 本あっても、登録できない時は「登録する」も上限の文言も出さず、MFA が有効な時は「登録する」を押せずに上限の文言を出す", async () => {
      await playedWith(DISABLED, listing(10, false), (play) =>
        Effect.gen(function* () {
          yield* play.expect(REGISTER_PASSKEY).toBeAbsent();
          yield* play.expect(LIMIT_NOTICE).toBeAbsent();
        }),
      );
      await playedWith(enabled(8), listing(10, true), (play) =>
        Effect.gen(function* () {
          yield* play.expect(REGISTER_PASSKEY).toHaveAttribute("aria-disabled", "true");
          yield* play.expect(LIMIT_NOTICE).toExist();
        }),
      );
    });

    test("一覧を読めない時は、パスキーの行に取得できなかった旨を alert で出し、MFA の行は残す", async () => {
      await playedWith(DISABLED, PasskeyList.Failed({ failure: "Unexpected" }), (play) =>
        Effect.gen(function* () {
          yield* play.expect(ALERT).toHaveText("パスキーの一覧を取得できませんでした。");
          yield* play.expect(ENABLE).toExist();
        }),
      );
    });

    test("一覧の読み出しが時間切れで終わった時は、パスキーの行に時間切れで取得できなかった旨を alert で出す", async () => {
      await playedWith(DISABLED, PasskeyList.Failed({ failure: "TimedOut" }), (play) =>
        play
          .expect(ALERT)
          .toHaveText(
            "パスキーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
          ),
      );
    });
  });
});

describe("パスキーの削除", () => {
  const LISTED = shown([UNUSED], false);
  const NAMED = "パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを";

  test("MFA が有効で登録できない時も、各項目に登録日と最後に使った日を名前に含む「削除」を出す", async () => {
    await playedWith(enabled(8), LISTED, (play) =>
      Effect.gen(function* () {
        yield* play.expect(button(`${NAMED}削除`)).toExist();
        yield* play.expect(REGISTER_PASSKEY).toBeAbsent();
      }),
    );
  });

  test("提供元の名前がある項目の「削除」は、名前に提供元を含む", async () => {
    const provider = "Google パスワードマネージャー";
    await playedWith(DISABLED, shown([{ ...UNUSED, providerName: provider }], false), (play) =>
      Effect.gen(function* () {
        yield* play.expect(exact(provider)).toExist();
        yield* play
          .expect(button(`${provider}、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除`))
          .toExist();
      }),
    );
  });

  test("「削除」を押すと、提供元と登録日と最後に使った日で対象を示す確認の dialog を出す", async () => {
    await playedWith(DISABLED, LISTED, (play) =>
      Effect.gen(function* () {
        yield* play.click(DELETE_PASSKEY);
        yield* play.expect(HtmlLocator.role("heading", { name: "パスキーの削除" })).toExist();
        yield* play
          .expect(
            exact(`${NAMED}削除します。削除すると、このパスキーではログインできなくなります。`),
          )
          .toExist();
        yield* play.expect(button("キャンセル")).toExist();
        yield* play.expect(button("削除する")).toExist();
      }),
    );
  });
});

describe("MFA の有効化の dialog を閉じる animation", () => {
  test("dialog を閉じる操作の後、dialog の題名は消え、「有効にする」が残る", async () => {
    await onSecurityPage(securityApi(), ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* play.expect(TITLE).toExist();
        yield* play.click(CLOSE);
        yield* play.expect(TITLE).toBeAbsent();
        yield* play.expect(ENABLE).toExist();
      }),
    );
  });
});

describe("リカバリーコードを出している間の読み直し", () => {
  test("有効でも無効でも、有効化と無効化の両方の部分から session 切れを受ける (片方を外すと、開いた dialog も消える)", async () => {
    for (const mfa of [DISABLED, enabled(8)]) {
      await loadedScene(mfa, (s) => {
        s.childEmit(MfaDisabling, MfaDisablingEvents.RequiredSignIn())
          .emitted(PageEvents.RequiredSignIn())
          .childEmit(MfaEnrollment, MfaEnrollmentEvents.RequiredSignIn())
          .emitted(PageEvents.RequiredSignIn());
      });
    }
  });

  test("別の読み直しが「有効」で届いても、リカバリーコードの dialog は消えない", async () => {
    const api = securityApi({ passkeys: [PASSKEY_ANSWER] });
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        const reloads = api.hold(STATUS);
        yield* deletePasskey(play);
        yield* openScanStep(play);
        yield* activate(play);
        reloads[0]?.(statusAnswer(10));
        yield* arrived;
        yield* play.expect(remainingText(10)).toExist();
        yield* play.expect(exact("aaaaa-11111")).toExist();
      }),
    );
  });
});

const nextThenBack = (play: SecurityPlay) =>
  Effect.gen(function* () {
    yield* play.click(NEXT);
    yield* play.click(BACK);
  });

const closeThenReopen = (play: SecurityPlay) =>
  Effect.gen(function* () {
    yield* play.click(CLOSE);
    yield* openScanStep(play);
  });

describe("MFA の有効化の dialog のコピーの結果の表示", () => {
  afterEach(restoreClipboard);

  const onScanStep = <E>(
    writeText: () => Promise<void>,
    body: (play: SecurityPlay) => Effect.Effect<void, E>,
  ) => {
    installClipboard(writeText);
    return onSecurityPage(securityApi(), ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* body(play);
      }),
    );
  };

  const copied = () => Promise.resolve();
  const denied = () => Promise.reject(new Error("denied"));

  const copyAgainAfter = <E>(between: (play: SecurityPlay) => Effect.Effect<void, E>) =>
    onScanStep(copied, (play) =>
      Effect.gen(function* () {
        yield* play.click(COPY_SECRET);
        yield* advanceClock(500);
        yield* between(play);
        yield* advanceClock(500);
        yield* play.click(COPY_SECRET);
        yield* advanceClock(2001);
        yield* play.expect(COPIED).toExist();
        yield* advanceClock(1000);
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );

  const goneAfterNextThenBack = (writeText: () => Promise<void>, result: Locator.Locator) =>
    onScanStep(writeText, (play) =>
      Effect.gen(function* () {
        yield* play.click(COPY_SECRET);
        yield* play.expect(result).toExist();
        yield* advanceClock(1000);
        yield* nextThenBack(play);
        yield* play.expect(Locator.text(QR_STEP_TEXT)).toExist();
        yield* play.expect(result).toBeAbsent();
      }),
    );

  const shownForThreeSeconds = (writeText: () => Promise<void>, result: Locator.Locator) =>
    onScanStep(writeText, (play) =>
      Effect.gen(function* () {
        yield* play.click(COPY_SECRET);
        yield* advanceClock(2999);
        yield* play.expect(result).toExist();
        yield* advanceClock(2);
        yield* play.expect(result).toBeAbsent();
      }),
    );

  test("QR の段階でコピーに成功した後に次へと戻るを押すと、「コピーしました」が出ていない", async () => {
    await goneAfterNextThenBack(copied, COPIED);
  });

  test("QR の段階でコピーに失敗した後に次へと戻るを押すと、「コピーできませんでした」が出ていない", async () => {
    await goneAfterNextThenBack(denied, NOT_COPIED);
  });

  test("QR の段階でコピーに成功した後に有効化が通ると、リカバリーコードの段階に「コピーしました」が出ていない", async () => {
    await onScanStep(copied, (play) =>
      Effect.gen(function* () {
        yield* play.click(COPY_SECRET);
        yield* advanceClock(1000);
        yield* activate(play);
        yield* play.expect(COPY_CODES).toExist();
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });

  test("リカバリーコードの段階でコピーした後に閉じて開き直すと、読み込み中と QR の段階に「コピーしました」が出ていない", async () => {
    installClipboard(copied);
    const api = securityApi();
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        yield* play.click(COPY_CODES);
        yield* play.expect(COPIED).toExist();
        yield* advanceClock(1000);
        const enrollment = api.hold(ENROLL);
        yield* play.click(CLOSE_AFTER_SAVING);
        yield* arrived;
        yield* openScanStep(play);
        yield* play.expect(Locator.text("読み込み中…")).toExist();
        yield* play.expect(COPIED).toBeAbsent();
        enrollment[0]?.(
          Response.json({
            enrollment_id: "enrollment-2",
            totp_uri: "otpauth://totp/me?secret=JBSWY3DPEHPK3PXP",
            recovery_codes: ["ccccc-33333"],
          }),
        );
        yield* arrived;
        yield* play.expect(COPY_SECRET).toExist();
        yield* play.expect(COPIED).toBeAbsent();
      }),
    );
  });

  test("コピーから 3 秒たつ直前は「コピーしました」が出ていて、3 秒たった直後は出ていない", async () => {
    await shownForThreeSeconds(copied, COPIED);
  });

  test("コピーに失敗してから 3 秒たつ直前は「コピーできませんでした」が出ていて、3 秒たった直後は出ていない", async () => {
    await shownForThreeSeconds(denied, NOT_COPIED);
  });

  test("2 回コピーすると、1 回目から 3 秒たっても出ていて、2 回目から 3 秒たつと消える", async () => {
    await copyAgainAfter(() => Effect.void);
  });

  test("次へと戻るの後にもう一度コピーすると、1 回目から 3 秒たっても出ていて、2 回目から 3 秒たつと消える", async () => {
    await copyAgainAfter(nextThenBack);
  });

  test("閉じて開き直した QR の段階でもう一度コピーすると、1 回目から 3 秒たっても出ていて、2 回目から 3 秒たつと消える", async () => {
    await copyAgainAfter(closeThenReopen);
  });
});
