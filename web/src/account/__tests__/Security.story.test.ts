import { afterEach, describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import {
  BACK,
  CANCEL,
  CLOSE,
  CLOSE_AFTER_SAVING,
  CODE_INPUT,
  DISABLE,
  ENABLE,
  INVALID_CODE_TEXT,
  QR_STEP_TEXT,
  SECRET,
  SUBMIT_DISABLE,
  SUBMIT_ENABLE,
  submitCode,
  TITLE,
} from "../../shared/__tests__/mfa-screen";
import { MFA_TITLE_ID } from "../../mfa/mfa-title-id";
import {
  CREATED_CREDENTIAL,
  installPasskeyBrowser,
  uninstallPasskeyBrowser,
} from "../../shared/__tests__/passkey-browser";
import { PasskeyList } from "../../passkey/passkey-settings";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { PageEvents } from "../page-contracts";
import { LoadSecuritySettings, SecurityMessage, SecurityNoDeps } from "../pages/Security";
import {
  ACTIVATE,
  activate,
  DELETE,
  deletePasskey,
  DISABLE_MFA,
  disableMfa,
  ENROLL,
  LIST,
  openScanStep,
  onSecurityPage,
  PASSKEY_ANSWER,
  REGISTER,
  REGISTER_PASSKEY,
  remainingText,
  type SecurityApi,
  securityApi,
  type SecurityPlay,
  STATUS,
  statusAnswer,
  typeDisablingCode,
} from "./security-play";
import { refused } from "../../shared/__tests__/routed-spa-http-client";

const RECOVERY_CODE = Locator.text("aaaaa-11111");

const notified = (tone: "Success" | "Error", text: string) => PageEvents.Notified({ tone, text });

const securityStory = Story.make(SecurityNoDeps, {});
type SecurityStory = Effect.Success<typeof securityStory>;

const story = (body: (s: SecurityStory) => void) => runScoped(Effect.map(securityStory, body));

const loadedAs = (
  mfa: Parameters<typeof SecurityMessage.SucceededLoadSecuritySettings>[0]["mfa"],
) =>
  SecurityMessage.SucceededLoadSecuritySettings({
    mfa,
    passkeyList: PasskeyList.Shown({ passkeys: [], registrable: true }),
    maybeTexts: Option.none(),
  });

const failedLoad = (
  failure: Parameters<typeof SecurityMessage.FailedLoadSecuritySettings>[0]["failure"],
  texts: { doneText: string; actionText: string } | undefined = undefined,
) =>
  SecurityMessage.FailedLoadSecuritySettings({
    failure,
    maybeTexts: Option.fromUndefinedOr(texts),
  });

const disabled = (s: SecurityStory) =>
  s.resolve(LoadSecuritySettings, loadedAs({ _tag: "Disabled" }));

const reloadWith = (doneText: string, actionText: string) =>
  LoadSecuritySettings.make({ maybeTexts: Option.some({ doneText, actionText }) });

afterEach(uninstallPasskeyBrowser);

describe("セキュリティの画面を開く", () => {
  test("開くと MFA の状態を読み、失敗すると取得できなかった状態にする", async () => {
    await story((s) => {
      s.expectExact(LoadSecuritySettings.make({ maybeTexts: Option.none() }));
      expect(s.model.settings._tag).toBe("Loading");
      s.resolve(LoadSecuritySettings, failedLoad("Unexpected"));
      expect(s.model.settings).toEqual({ _tag: "Failed", failure: "Unexpected" });
    });
  });
});

describe("セキュリティの設定を読む要求", () => {
  test("MFA の状態とパスキーの一覧を同時に読み、リカバリーコードの残りの数を渡す", async () => {
    const api = securityApi({ passkeys: [PASSKEY_ANSWER] });
    const status = api.hold(STATUS);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        expect([api.countOf(STATUS), api.countOf(LIST)]).toEqual([1, 1]);
        status[0]?.(statusAnswer(7));
        yield* arrived;
        yield* play.expect(remainingText(7)).toExist();
        yield* play.expect(Locator.text("登録日 2026/03/04")).toExist();
      }),
    );
  });
});

describe("古い読み直し", () => {
  const reloadedTwice = (api: SecurityApi, play: SecurityPlay) =>
    Effect.gen(function* () {
      const reloads = api.hold(STATUS);
      yield* deletePasskey(play);
      yield* disableMfa(play);
      expect(reloads).toHaveLength(2);
      return reloads;
    });

  test("古い読み直しの結果は、成功でも失敗でも知らせず、状態も変えない", async () => {
    for (const stale of [statusAnswer(3), new Response(null, { status: 500 })]) {
      const api = securityApi({ mfa: 9, passkeys: [PASSKEY_ANSWER] });
      await onSecurityPage(api, ({ play }) =>
        Effect.gen(function* () {
          const reloads = yield* reloadedTwice(api, play);
          reloads[0]?.(stale);
          yield* arrived;
          yield* play.expect(remainingText(9)).toExist();
          expect(play.root.emitted).toEqual([]);
          reloads[1]?.(statusAnswer("disabled"));
          yield* arrived;
          yield* play.expect(ENABLE).toExist();
          expect(play.root.emitted).toEqual([
            notified("Success", "多要素認証 (MFA) を無効にしました。"),
          ]);
        }),
      );
    }
  });
});

describe("MFA の有効化", () => {
  test("有効化の二重の submit は有効化を 1 回だけ送り、空白を除いたコードを送る", async () => {
    const api = securityApi();
    const activation = api.hold(ACTIVATE);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* submitCode(play, "123 456");
        yield* play.click(SUBMIT_ENABLE);
        yield* play.expectIgnored();
        yield* arrived;
        expect(activation).toHaveLength(1);
        expect(api.bodyOf(ACTIVATE)).toMatchObject({ code: "123456" });
      }),
    );
  });

  test("開く操作の二重の click では登録を 1 回だけ送る", async () => {
    const api = securityApi();
    const enrollment = api.hold(ENROLL);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* openScanStep(play);
        expect(enrollment).toHaveLength(1);
      }),
    );
  });

  test("古い有効化の応答は、今の段を変えない", async () => {
    const api = securityApi();
    const activation = api.hold(ACTIVATE);
    await onSecurityPage(api, ({ play, reopen }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        reopen();
        yield* play.expect(TITLE).toBeAbsent();
        yield* arrived;
        yield* openScanStep(play);
        yield* activate(play);
        expect(activation).toHaveLength(2);
        activation[0]?.(Response.json({ ok: true }));
        yield* arrived;
        yield* play.expect(CODE_INPUT).toExist();
        yield* play.expect(RECOVERY_CODE).toBeAbsent();
      }),
    );
  });

  test("リカバリーコードを出している間は状態を読み直さず、閉じると読み直して有効にした旨を知らせる", async () => {
    const api = securityApi();
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        yield* play.expect(RECOVERY_CODE).toExist();
        expect(api.countOf(STATUS)).toBe(1);
        api.answerWith(STATUS, () => statusAnswer(2));
        yield* play.click(CLOSE_AFTER_SAVING);
        yield* arrived;
        yield* play.expect(remainingText(2)).toExist();
        expect(api.countOf(STATUS)).toBe(2);
        expect(play.root.emitted).toEqual([
          notified("Success", "多要素認証 (MFA) を有効にしました。"),
        ]);
      }),
    );
  });

  test("リカバリーコードは Model の中で伏せたまま持つ", async () => {
    await onSecurityPage(securityApi(), ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* play.expect(Locator.text(SECRET)).toExist();
        const scanning = JSON.stringify(play.root.log());
        expect(scanning).toContain("SucceededEnrollMfa");
        yield* activate(play);
        yield* play.expect(RECOVERY_CODE).toExist();
        const showingCodes = JSON.stringify(play.root.log());
        expect(showingCodes).toContain("SucceededActivateMfa");
        expect(scanning).not.toContain(SECRET);
        expect(showingCodes).not.toContain("aaaaa-11111");
      }),
    );
  });

  test("閉じて開き直すと、同じ登録で再開し登録を送り直さない", async () => {
    const api = securityApi();
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* play.click(CLOSE);
        yield* play.expect(TITLE).toBeAbsent();
        yield* openScanStep(play);
        yield* play.expect(Locator.text(QR_STEP_TEXT)).toExist();
        expect(api.countOf(ENROLL)).toBe(1);
      }),
    );
  });

  test("登録が入れ替わって失敗した後に開き直すと、登録をやり直す", async () => {
    const api = securityApi();
    api.answerWith(ACTIVATE, () => refused(409, "EnrollmentChanged"));
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        yield* play.click(BACK);
        yield* play.click(CLOSE);
        yield* openScanStep(play);
        expect(api.countOf(ENROLL)).toBe(2);
      }),
    );
  });
});

describe("MFA の無効化", () => {
  test("無効化の二重の submit は 1 回だけ送り、成功で状態を読み直す", async () => {
    const api = securityApi({ mfa: 8 });
    const disabling = api.hold(DISABLE_MFA);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* disableMfa(play);
        yield* play.click(SUBMIT_DISABLE);
        yield* play.expectIgnored();
        yield* arrived;
        expect(disabling).toHaveLength(1);
        expect(api.countOf(STATUS)).toBe(1);
        api.answerWith(STATUS, () => statusAnswer("disabled"));
        disabling[0]?.(Response.json({ ok: true }));
        yield* arrived;
        yield* arrived;
        yield* play.expect(ENABLE).toExist();
        expect(api.countOf(STATUS)).toBe(2);
      }),
    );
  });

  test("古い状態の読み直しの結果は、新しい読み直しの後の状態を戻さない", async () => {
    const api = securityApi({ mfa: 9, passkeys: [PASSKEY_ANSWER] });
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        const reloads = api.hold(STATUS);
        yield* deletePasskey(play);
        yield* disableMfa(play);
        reloads[1]?.(statusAnswer("disabled"));
        yield* arrived;
        yield* play.expect(ENABLE).toExist();
        reloads[0]?.(statusAnswer(9));
        yield* arrived;
        yield* play.expect(ENABLE).toExist();
        yield* play.expect(remainingText(9)).toBeAbsent();
      }),
    );
  });

  test("無効化の失敗は MFA の画面どうしで同じ文言を出す", async () => {
    const api = securityApi({ mfa: 8 });
    api.answerWith(DISABLE_MFA, () => refused(400, "InvalidCode"));
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* disableMfa(play);
        yield* play.expect(Locator.text(INVALID_CODE_TEXT)).toExist();
        expect(api.countOf(STATUS)).toBe(1);
      }),
    );
  });
});

describe("MFA の無効化の dialog の入力", () => {
  test.each([
    ["キャンセルの操作", CANCEL],
    ["閉じる要求 (Esc と閉じるボタン)", CLOSE],
  ] as const)("%s の後は、コードの入力と送信の button が消え、無効化を送らない", async (_name, close) => {
    const api = securityApi({ mfa: 8 });
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* typeDisablingCode(play);
        yield* play.click(close);
        yield* play.expect(SUBMIT_DISABLE).toBeAbsent();
        yield* arrived;
        expect([api.countOf(DISABLE_MFA), api.countOf(STATUS)]).toEqual([0, 1]);
      }),
    );
  });

  test("dialog を開いたまま page を作り直すと、入力は残らず、無効化を送らない", async () => {
    const api = securityApi({ mfa: 8 });
    await onSecurityPage(api, ({ play, reopen }) =>
      Effect.gen(function* () {
        yield* typeDisablingCode(play);
        reopen();
        yield* play.expect(CODE_INPUT).toBeAbsent();
        yield* arrived;
        yield* play.click(DISABLE);
        yield* play.expect(CODE_INPUT).toHaveValue("");
        expect(api.countOf(DISABLE_MFA)).toBe(0);
      }),
    );
  });

  test("コードを打って閉じた後に開き直すと、空の入力で始まる", async () => {
    await onSecurityPage(securityApi({ mfa: 8 }), ({ play }) =>
      Effect.gen(function* () {
        yield* typeDisablingCode(play);
        yield* play.click(CANCEL);
        yield* play.expect(CODE_INPUT).toBeAbsent();
        yield* play.click(DISABLE);
        yield* play.expect(CODE_INPUT).toHaveValue("");
      }),
    );
  });

  test("無効化に成功して閉じる animation の間に開き直しても、読み直しは前の結果の 1 回だけ出し、閉じても出し直さない", async () => {
    const api = securityApi({ mfa: 8 });
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* disableMfa(play);
        yield* play.click(DISABLE);
        yield* play.click(CANCEL);
        yield* arrived;
        yield* play.expect(CODE_INPUT).toBeAbsent();
        expect(api.countOf(STATUS)).toBe(2);
      }),
    );
  });
});

describe("MFA の有効化と無効化の後の知らせ", () => {
  test("有効化の後にリカバリーコードを閉じると、有効にした旨の知らせと、表示の更新の失敗の時の文言を添えて読み直す", async () => {
    await story((s) => {
      disabled(s)
        .send(SecurityMessage.ClosedAfterEnablingMfa())
        .expectExact(
          HtmlCommand.Focus,
          reloadWith("多要素認証 (MFA) を有効にしました。", "多要素認証 (MFA) を有効にしました"),
        )
        .resolve(HtmlCommand.Focus, { found: true })
        .resolve(LoadSecuritySettings, loadedAs({ _tag: "Enabled", recoveryCodesRemaining: 10 }));
    });
  });

  test("無効化に成功して dialog が閉じると、無効にした旨の知らせと、表示の更新の失敗の時の文言を添えて読み直す", async () => {
    await story((s) => {
      disabled(s)
        .send(SecurityMessage.DisabledMfa())
        .expectExact(
          HtmlCommand.Focus,
          reloadWith("多要素認証 (MFA) を無効にしました。", "多要素認証 (MFA) を無効にしました"),
        )
        .resolve(HtmlCommand.Focus, { found: true })
        .resolve(LoadSecuritySettings, loadedAs({ _tag: "Disabled" }));
    });
  });

  test("有効化と無効化の後は、MFA の見出しへ focus を移す", async () => {
    const title = Locator.attr("id", MFA_TITLE_ID);
    await onSecurityPage(securityApi(), ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        yield* play.click(CLOSE_AFTER_SAVING);
        yield* play.expect(title).toBeFocused();
      }),
    );
    await onSecurityPage(securityApi({ mfa: 8 }), ({ play }) =>
      Effect.gen(function* () {
        yield* disableMfa(play);
        yield* play.expect(title).toBeFocused();
      }),
    );
  });
});

describe("session の切れた操作", () => {
  test("状態の取得・有効化・無効化が Unauthorized を受けると、ログインを求める", async () => {
    const emittedAfter = (
      expiring: string,
      operate: (play: SecurityPlay) => Effect.Effect<unknown, unknown>,
      mfa: number | "disabled" = "disabled",
    ) => {
      const api = securityApi({ mfa });
      api.answerWith(expiring, () => refused(401, "Unauthorized"));
      return onSecurityPage(api, ({ play }) =>
        Effect.gen(function* () {
          yield* operate(play);
          yield* arrived;
          yield* play.expect(HtmlLocator.role("heading", { name: "セキュリティ" })).toExist();
          return play.root.emitted;
        }),
      );
    };
    const enabling = (play: SecurityPlay) => Effect.andThen(openScanStep(play), activate(play));
    expect([
      await emittedAfter(STATUS, () => Effect.void),
      await emittedAfter(ENROLL, openScanStep),
      await emittedAfter(ACTIVATE, enabling),
      await emittedAfter(DISABLE_MFA, disableMfa, 8),
    ]).toEqual(Array.from({ length: 4 }, () => [PageEvents.RequiredSignIn()]));
  });

  test("リカバリーコードを出している間に閉じる要求が来ても、有効化の処理中は捨てる", async () => {
    const api = securityApi();
    const activation = api.hold(ACTIVATE);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* activate(play);
        yield* play.expect(CLOSE).toBeDisabled();
        yield* play.expect(TITLE).toExist();
        activation[0]?.(Response.json({ ok: true }));
        yield* arrived;
        yield* play.expect(RECOVERY_CODE).toExist();
      }),
    );
  });
});

describe("登録と状態の取得の失敗", () => {
  test("登録が拒まれると、MFA の画面どうしで同じ文言を dialog に出す", async () => {
    const api = securityApi();
    api.answerWith(ENROLL, () => refused(409, "AlreadyEnabled"));
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* play
          .expect(
            Locator.text("多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。"),
          )
          .toExist();
      }),
    );
  });

  const QR_CODE = HtmlLocator.role("img", { name: "認証アプリで読み取る QR コード" });

  const untilDrawn = (play: SecurityPlay) =>
    Effect.promise(async () => {
      const settled = () => /(Succeeded|Failed)DrawQrCode/.test(JSON.stringify(play.root.log()));
      for (let turn = 0; turn < 1_000 && !settled(); turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(settled()).toBe(true);
    });

  test("登録の後に QR を描き、描けなければ描けなかった状態にする", async () => {
    const api = securityApi();
    api.answerWith(ENROLL, () =>
      Response.json({
        enrollment_id: "enrollment-1",
        totp_uri: `otpauth://totp/me?secret=${"A".repeat(10_000)}`,
        recovery_codes: ["aaaaa-11111"],
      }),
    );
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* untilDrawn(play);
        yield* play.expect(Locator.text("QR コードを表示できませんでした。")).toExist();
        yield* play.expect(QR_CODE).toBeAbsent();
      }),
    );
  });

  test("QR を描けたら、その画像を伏せたまま持つ", async () => {
    await onSecurityPage(securityApi(), ({ play }) =>
      Effect.gen(function* () {
        yield* openScanStep(play);
        yield* untilDrawn(play);
        yield* play.expect(QR_CODE).toHaveAttribute("src", /^data:image\/png;base64,/);
        const drawn = JSON.stringify(play.root.log());
        expect(drawn).toContain("SucceededDrawQrCode");
        expect(drawn).not.toContain("base64");
      }),
    );
  });

  test("読み直しが失敗すると状態を残し、再読み込みの案内を出す", async () => {
    await story((s) => {
      disabled(s).send(SecurityMessage.DisabledMfa()).resolve(HtmlCommand.Focus, { found: true });
      const before = s.model;
      s.resolve(
        LoadSecuritySettings,
        failedLoad("Unexpected", {
          doneText: "多要素認証 (MFA) を無効にしました。",
          actionText: "多要素認証 (MFA) を無効にしました",
        }),
      ).emitted(
        notified(
          "Error",
          "多要素認証 (MFA) を無効にしましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
        ),
      );
      expect(s.model).toEqual(before);
    });
  });

  test("古い画面の状態の応答は、今の画面を変えない", async () => {
    const api = securityApi();
    const status = api.hold(STATUS);
    await onSecurityPage(api, ({ play, reopen }) =>
      Effect.gen(function* () {
        reopen();
        yield* play.expect(HtmlLocator.role("status")).toExist();
        yield* arrived;
        expect(status).toHaveLength(2);
        status[0]?.(statusAnswer(3));
        yield* arrived;
        yield* play.expect(HtmlLocator.role("status")).toExist();
        yield* play.expect(remainingText(3)).toBeAbsent();
        status[1]?.(statusAnswer(5));
        yield* arrived;
        yield* play.expect(remainingText(5)).toExist();
      }),
    );
  });
});

describe("パスキーを変えた後の読み直しの失敗", () => {
  test("登録と削除の後の読み直しが失敗した時に出す文言を、読み直しに添える", async () => {
    await story((s) => {
      disabled(s)
        .send(SecurityMessage.RegisteredPasskey())
        .expectExact(reloadWith("パスキーを登録しました。", "パスキーを登録しました"))
        .resolve(LoadSecuritySettings, loadedAs({ _tag: "Disabled" }))
        .send(SecurityMessage.DeletedPasskey())
        .expectExact(reloadWith("パスキーを削除しました。", "パスキーを削除しました"))
        .resolve(LoadSecuritySettings, loadedAs({ _tag: "Disabled" }));
    });
  });
});

describe("パスキーの登録の結果を画面に返す", () => {
  const registering = (api: SecurityApi) => {
    installPasskeyBrowser(() => Promise.resolve(CREATED_CREDENTIAL));
    return onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* play.click(REGISTER_PASSKEY);
        for (let turn = 0; turn < 5; turn += 1) {
          yield* arrived;
        }
        yield* play.expect(REGISTER_PASSKEY).toExist();
        return play.root.emitted;
      }),
    );
  };

  test("登録できると一覧と MFA を読み直し、読めたら登録した旨を知らせる", async () => {
    const api = securityApi();
    expect(await registering(api)).toEqual([notified("Success", "パスキーを登録しました。")]);
    expect([api.countOf(STATUS), api.countOf(LIST)]).toEqual([2, 2]);
  });

  test("登録に失敗すると、その文言を error で知らせる", async () => {
    const api = securityApi();
    api.answerWith(REGISTER, () => refused(409, "PasskeyAlreadyRegistered"));
    expect(await registering(api)).toEqual([
      notified("Error", "このパスキーはすでに登録されています。"),
    ]);
    expect(api.countOf(STATUS)).toBe(1);
  });

  test("登録の途中で session が切れると、ログインし直しを頼む", async () => {
    const api = securityApi();
    api.answerWith(REGISTER, () => refused(401, "Unauthorized"));
    expect(await registering(api)).toEqual([PageEvents.RequiredSignIn()]);
  });
});

describe("パスキーの削除の結果を画面に返す", () => {
  test("削除できると、dialog が閉じ始めた時に一覧と MFA を読み直し、読めたら削除した旨を知らせる", async () => {
    const api = securityApi({ passkeys: [PASSKEY_ANSWER] });
    const deletion = api.hold(DELETE);
    await onSecurityPage(api, ({ play }) =>
      Effect.gen(function* () {
        yield* deletePasskey(play);
        expect(api.countOf(LIST)).toBe(1);
        api.answerWith(LIST, () => Response.json({ passkeys: [] }));
        deletion[0]?.(Response.json({ ok: true }));
        yield* arrived;
        yield* arrived;
        yield* play.expect(Locator.text("登録したパスキーはありません")).toExist();
        expect([api.countOf(STATUS), api.countOf(LIST)]).toEqual([2, 2]);
        expect(play.root.emitted).toEqual([notified("Success", "パスキーを削除しました。")]);
      }),
    );
  });
});
