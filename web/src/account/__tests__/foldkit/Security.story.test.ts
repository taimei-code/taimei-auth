import { describe, expect, test } from "bun:test";
import { DateTime, Effect, Fiber, Option, Redacted } from "effect";
import { Command, expectOutMessage, given, message, model, story } from "foldkit/story";

import * as MfaDisabling from "../../../mfa/foldkit/mfa-disabling";
import * as MfaEnrollment from "../../../mfa/foldkit/mfa-enrollment";
import * as PasskeySettings from "../../../passkey/foldkit/passkey-settings";
import {
  FIRST_DIALOG_CLOSING_MESSAGES,
  FIRST_DIALOG_OPENING,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { arrived, runHoldingSpaHttpClient } from "../../../shared/__tests__/held-spa-http-client";
import { isDialogVisible } from "../../../shared/foldkit/ui/dialog-view";
import {
  init,
  LoadSecuritySettings,
  Message,
  type Model,
  OutMessage,
  update,
} from "../../pages/foldkit/Security";

const VISIT = 5;

const ENROLLMENT = {
  enrollmentId: "enrollment-1",
  totpUri: Redacted.make("otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP"),
  recoveryCodes: Redacted.make(["aaaaa-11111", "bbbbb-22222"]),
};

const enrollmentMessage = (message: MfaEnrollment.Message) =>
  Message.GotMfaEnrollmentMessage({ message });

const disablingMessage = (message: MfaDisabling.Message) =>
  Message.GotMfaDisablingMessage({ message });

const passkeyMessage = (message: PasskeySettings.Message) =>
  Message.GotPasskeySettingsMessage({ message });

const disabled = (): Model =>
  update(
    init(VISIT).model,
    Message.SucceededLoadSecuritySettings({
      passkeyList: { _tag: "Loading" },
      visit: VISIT,
      refreshNumber: 0,
      mfa: { _tag: "Disabled" },
      maybeTexts: Option.none(),
    }),
  ).model;

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const verifying = (): Model =>
  send(
    disabled(),
    enrollmentMessage(MfaEnrollment.Message.ClickedEnable()),
    enrollmentMessage(
      MfaEnrollment.Message.SucceededEnrollMfa({
        visit: VISIT,
        requestNumber: 1,
        enrollment: ENROLLMENT,
      }),
    ),
    enrollmentMessage(MfaEnrollment.Message.ClickedNext()),
    enrollmentMessage(MfaEnrollment.Message.UpdatedCode({ value: "123 456" })),
  );

const showingRecoveryCodes = (): Model =>
  send(
    verifying(),
    enrollmentMessage(MfaEnrollment.Message.SubmittedCode()),
    enrollmentMessage(
      MfaEnrollment.Message.SucceededActivateMfa({ visit: VISIT, requestNumber: 2 }),
    ),
  );

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;
const enrollmentDialogPaintedClosing = enrollmentMessage(
  MfaEnrollment.Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING }),
);
const enrollmentDialogClosed = enrollmentMessage(
  MfaEnrollment.Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
);
const disablingDialogPaintedClosing = disablingMessage(
  MfaDisabling.Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING }),
);
const disablingDialogClosed = disablingMessage(
  MfaDisabling.Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
);

const passkeyDialogPaintedClosing = passkeyMessage(
  PasskeySettings.Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING }),
);
const passkeyDialogClosed = passkeyMessage(
  PasskeySettings.Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
);

const loadsSettings = (current: Model, next: Message) =>
  (update(current, next).commands ?? []).some(
    (command) => command.name === LoadSecuritySettings.name,
  );

describe("セキュリティの画面を開く", () => {
  test("開くと MFA の状態を読み、失敗すると取得できなかった状態にする", () => {
    expect(init(VISIT).commands).toMatchObject([{ name: LoadSecuritySettings.name }]);
    expect(
      update(
        init(VISIT).model,
        Message.FailedLoadSecuritySettings({
          visit: VISIT,
          refreshNumber: 0,
          failure: "Unexpected",
          maybeTexts: Option.none(),
        }),
      ).model.mfa._tag,
    ).toBe("Failed");
  });
});

describe("セキュリティの設定を読む要求", () => {
  test("MFA の状態とパスキーの一覧を同時に読み、リカバリーコードの残りの数を渡す", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const loading = yield* Effect.forkChild(
          LoadSecuritySettings({
            visit: VISIT,
            refreshNumber: 0,
            maybeTexts: Option.none(),
          }).effect.pipe(Effect.provide(api.layer)),
        );
        yield* arrived;
        expect(api.requests.map(({ path }) => path).toSorted()).toEqual([
          "/api/account/mfa",
          "/api/account/passkeys",
        ]);
        for (const [index, { path }] of api.requests.entries()) {
          api.answer(
            index,
            path.endsWith("/mfa")
              ? { enabled: true, recovery_codes_remaining: 7 }
              : { passkeys: [] },
          );
        }
        expect(yield* Fiber.join(loading)).toMatchObject({
          mfa: { _tag: "Enabled", recoveryCodesRemaining: 7 },
          passkeyList: { _tag: "Shown", passkeys: [] },
        });
      }),
    );
  });
});

describe("古い読み直し", () => {
  test("古い読み直しの結果は、成功でも失敗でも知らせず、状態も変えない", () => {
    const texts = Option.some({ doneText: "済んだ。", actionText: "済んだ" });
    const reloading: Model = { ...disabled(), refreshNumber: 2 };
    for (const stale of [
      Message.SucceededLoadSecuritySettings({
        passkeyList: { _tag: "Loading" },
        visit: VISIT,
        refreshNumber: 1,
        mfa: { _tag: "Enabled", recoveryCodesRemaining: 10 },
        maybeTexts: texts,
      }),
      Message.FailedLoadSecuritySettings({
        visit: VISIT,
        refreshNumber: 1,
        failure: "Unexpected",
        maybeTexts: texts,
      }),
    ]) {
      const result = update(reloading, stale);
      expect(result.model).toEqual(reloading);
      expect(result.outMessage).toBeUndefined();
    }
  });
});

describe("MFA の有効化", () => {
  test("有効化の二重の submit は有効化を 1 回だけ送り、空白を除いたコードを送る", () => {
    const submit = enrollmentMessage(MfaEnrollment.Message.SubmittedCode());
    const first = update(verifying(), submit);
    const second = update(first.model, submit);
    expect(first.commands).toMatchObject([
      { name: MfaEnrollment.ActivateMfa.name, args: { code: "123456" } },
    ]);
    expect(second.commands ?? []).toEqual([]);
  });

  test("開く操作の二重の click では登録を 1 回だけ送る", () => {
    const click = enrollmentMessage(MfaEnrollment.Message.ClickedEnable());
    const first = update(disabled(), click);
    const second = update(first.model, click);
    expect(
      (first.commands ?? []).filter((command) => command.name === MfaEnrollment.EnrollMfa.name),
    ).toHaveLength(1);
    expect(
      (second.commands ?? []).filter((command) => command.name === MfaEnrollment.EnrollMfa.name),
    ).toHaveLength(0);
  });

  test("古い有効化の応答は、今の段を変えない", () => {
    const submitted = send(verifying(), enrollmentMessage(MfaEnrollment.Message.SubmittedCode()));
    const stale = send(
      submitted,
      enrollmentMessage(
        MfaEnrollment.Message.SucceededActivateMfa({ visit: VISIT, requestNumber: 1 }),
      ),
    );
    expect(stale.enrollment.step._tag).toBe("Verify");
  });

  test("リカバリーコードを出している間は状態を読み直さず、閉じると読み直して有効にした旨を知らせる", () => {
    const codes = showingRecoveryCodes();
    expect(codes.enrollment.step._tag).toBe("RecoveryCodes");
    expect(
      loadsSettings(codes, enrollmentMessage(MfaEnrollment.Message.UpdatedCode({ value: "1" }))),
    ).toBe(false);
    const closing = enrollmentMessage(MfaEnrollment.Message.ClickedCloseAfterSavingCodes());
    expect(loadsSettings(codes, closing)).toBe(false);
    const closed = update(
      send(codes, closing, enrollmentDialogPaintedClosing),
      enrollmentDialogClosed,
    );
    expect(
      (closed.commands ?? []).some((command) => command.name === LoadSecuritySettings.name),
    ).toBe(true);
    story(
      update,
      given(closed.model),
      message(
        Message.SucceededLoadSecuritySettings({
          passkeyList: { _tag: "Loading" },
          visit: VISIT,
          refreshNumber: 1,
          mfa: { _tag: "Enabled", recoveryCodesRemaining: 2 },
          maybeTexts: Option.some({
            doneText: "多要素認証 (MFA) を有効にしました。",
            actionText: "多要素認証 (MFA) を有効にしました",
          }),
        }),
      ),
      expectOutMessage(
        OutMessage.Notified({ tone: "Success", text: "多要素認証 (MFA) を有効にしました。" }),
      ),
    );
  });

  test("リカバリーコードは Model の中で伏せたまま持つ", () => {
    const codes = showingRecoveryCodes();
    expect(JSON.stringify(codes)).not.toContain("aaaaa-11111");
    expect(String(codes.enrollment.maybeResumableEnrollment)).not.toContain("JBSWY3DPEHPK3PXP");
  });

  test("閉じて開き直すと、同じ登録で再開し登録を送り直さない", () => {
    const scanned = send(
      disabled(),
      enrollmentMessage(MfaEnrollment.Message.ClickedEnable()),
      enrollmentMessage(
        MfaEnrollment.Message.SucceededEnrollMfa({
          visit: VISIT,
          requestNumber: 1,
          enrollment: ENROLLMENT,
        }),
      ),
      enrollmentMessage(
        MfaEnrollment.Message.GotDialogMessage({
          message: { _tag: "RequestedClose" },
        }),
      ),
    );
    const reopened = update(scanned, enrollmentMessage(MfaEnrollment.Message.ClickedEnable()));
    expect(reopened.model.enrollment.step._tag).toBe("Scan");
    expect(
      (reopened.commands ?? []).filter((command) => command.name === MfaEnrollment.EnrollMfa.name),
    ).toHaveLength(0);
  });

  test("登録が入れ替わって失敗した後に開き直すと、登録をやり直す", () => {
    const changed = send(
      verifying(),
      enrollmentMessage(MfaEnrollment.Message.SubmittedCode()),
      enrollmentMessage(
        MfaEnrollment.Message.FailedActivateMfa({
          visit: VISIT,
          requestNumber: 2,
          failure: "EnrollmentChanged",
        }),
      ),
    );
    expect(Option.isNone(changed.enrollment.maybeResumableEnrollment)).toBe(true);
  });
});

describe("MFA の無効化", () => {
  test("無効化の二重の submit は 1 回だけ送り、成功で状態を読み直す", () => {
    const entered = send(
      disabled(),
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
      disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "654321" })),
    );
    const submit = disablingMessage(MfaDisabling.Message.SubmittedCode());
    const first = update(entered, submit);
    const second = update(first.model, submit);
    expect(first.commands).toMatchObject([{ name: MfaDisabling.DisableMfa.name }]);
    expect(second.commands ?? []).toEqual([]);
    const succeeded = disablingMessage(
      MfaDisabling.Message.SucceededDisableMfa({ visit: VISIT, requestNumber: 1 }),
    );
    expect(loadsSettings(first.model, succeeded)).toBe(false);
    expect(
      loadsSettings(
        send(first.model, succeeded, disablingDialogPaintedClosing),
        disablingDialogClosed,
      ),
    ).toBe(true);
  });

  test("古い状態の読み直しの結果は、新しい読み直しの後の状態を戻さない", () => {
    const enabled = update(
      disabled(),
      Message.SucceededLoadSecuritySettings({
        passkeyList: { _tag: "Loading" },
        visit: VISIT,
        refreshNumber: 0,
        mfa: { _tag: "Enabled", recoveryCodesRemaining: 10 },
        maybeTexts: Option.none(),
      }),
    ).model;
    const reloaded = send(
      enabled,
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
      disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "654321" })),
      disablingMessage(MfaDisabling.Message.SubmittedCode()),
      disablingMessage(
        MfaDisabling.Message.SucceededDisableMfa({ visit: VISIT, requestNumber: 1 }),
      ),
      disablingDialogPaintedClosing,
      disablingDialogClosed,
    );
    const stale = update(
      reloaded,
      Message.SucceededLoadSecuritySettings({
        passkeyList: { _tag: "Loading" },
        visit: VISIT,
        refreshNumber: 0,
        mfa: { _tag: "Enabled", recoveryCodesRemaining: 10 },
        maybeTexts: Option.none(),
      }),
    ).model;
    expect(stale.refreshNumber).toBe(1);
    expect(stale.mfa).toEqual(enabled.mfa);
  });

  test("無効化の失敗は MFA の画面どうしで同じ文言を出す", () => {
    const failed = send(
      disabled(),
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
      disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "000000" })),
      disablingMessage(MfaDisabling.Message.SubmittedCode()),
      disablingMessage(
        MfaDisabling.Message.FailedDisableMfa({
          visit: VISIT,
          requestNumber: 1,
          failure: "InvalidCode",
        }),
      ),
    );
    expect(JSON.stringify(failed.disabling)).toContain("入力されたコードが正しくありません。");
  });
});

describe("MFA の無効化の dialog の入力", () => {
  const typed = (): Model =>
    send(
      disabled(),
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
      disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "654321" })),
    );

  const submit = disablingMessage(MfaDisabling.Message.SubmittedCode());

  test.each([
    ["キャンセルの操作", disablingMessage(MfaDisabling.Message.ClickedCancel())],
    [
      "閉じる要求 (Esc と閉じるボタン)",
      disablingMessage(
        MfaDisabling.Message.GotDialogMessage({ message: { _tag: "RequestedClose" } }),
      ),
    ],
  ] as const)("%s の後、閉じる animation の間に送った submit は、無効化を送らず状態を変えない", (_name, close) => {
    const closing = send(typed(), close);
    const submitted = update(closing, submit);
    expect(submitted.commands ?? []).toEqual([]);
    expect(submitted.model).toEqual(closing);
  });

  test("dialog の表示に失敗して閉じた状態へ戻ると、入力は残らず、submit は無効化を送らない", () => {
    const failedToShow = send(
      typed(),
      disablingMessage(
        MfaDisabling.Message.GotDialogMessage({ message: { _tag: "FailedShowDialog" } }),
      ),
    );
    expect(JSON.stringify(failedToShow)).not.toContain("654321");
    expect(update(failedToShow, submit).commands ?? []).toEqual([]);
  });

  test("閉じ終わると入力は残らず、開き直すと空の入力で始まる", () => {
    const closed = send(
      typed(),
      disablingMessage(MfaDisabling.Message.ClickedCancel()),
      disablingDialogPaintedClosing,
      disablingDialogClosed,
    );
    expect(JSON.stringify(closed)).not.toContain("654321");
    expect(
      JSON.stringify(send(closed, disablingMessage(MfaDisabling.Message.ClickedDisable()))),
    ).not.toContain("654321");
  });

  test("無効化に成功して閉じる animation の間に開き直すと、前の結果をそこで報告して読み直し、後の閉じ終わりで出し直さない", () => {
    const closingAfterSuccess = send(
      typed(),
      submit,
      disablingMessage(
        MfaDisabling.Message.SucceededDisableMfa({ visit: VISIT, requestNumber: 1 }),
      ),
    );
    const reopened = update(
      closingAfterSuccess,
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
    );
    expect(
      (reopened.commands ?? []).filter((command) => command.name === LoadSecuritySettings.name),
    ).toHaveLength(1);
    expect(
      loadsSettings(send(reopened.model, disablingDialogPaintedClosing), disablingDialogClosed),
    ).toBe(false);
  });
});

describe("MFA の有効化と無効化の後の知らせ", () => {
  test("有効化の後にリカバリーコードを閉じると、有効にした旨の知らせと、表示の更新の失敗の時の文言を添えて読み直す", () => {
    const closed = update(
      send(
        showingRecoveryCodes(),
        enrollmentMessage(MfaEnrollment.Message.ClickedCloseAfterSavingCodes()),
        enrollmentDialogPaintedClosing,
      ),
      enrollmentDialogClosed,
    );
    expect(
      (closed.commands ?? []).find((command) => command.name === LoadSecuritySettings.name),
    ).toMatchObject({
      args: {
        maybeTexts: Option.some({
          doneText: "多要素認証 (MFA) を有効にしました。",
          actionText: "多要素認証 (MFA) を有効にしました",
        }),
      },
    });
  });

  test("無効化に成功して dialog が閉じると、無効にした旨の知らせと、表示の更新の失敗の時の文言を添えて読み直す", () => {
    const closed = update(
      send(
        disabled(),
        disablingMessage(MfaDisabling.Message.ClickedDisable()),
        disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "654321" })),
        disablingMessage(MfaDisabling.Message.SubmittedCode()),
        disablingMessage(
          MfaDisabling.Message.SucceededDisableMfa({ visit: VISIT, requestNumber: 1 }),
        ),
        disablingDialogPaintedClosing,
      ),
      disablingDialogClosed,
    );
    expect(
      (closed.commands ?? []).find((command) => command.name === LoadSecuritySettings.name),
    ).toMatchObject({
      args: {
        maybeTexts: Option.some({
          doneText: "多要素認証 (MFA) を無効にしました。",
          actionText: "多要素認証 (MFA) を無効にしました",
        }),
      },
    });
  });
});

describe("session の切れた操作", () => {
  test("状態の取得・有効化・無効化が Unauthorized を受けると、ログインを求める", () => {
    expect(
      update(
        init(VISIT).model,
        Message.FailedLoadSecuritySettings({
          visit: VISIT,
          refreshNumber: 0,
          failure: "Unauthorized",
          maybeTexts: Option.none(),
        }),
      ).outMessage,
    ).toEqual(OutMessage.RequiredSignIn());
    const submitted = send(verifying(), enrollmentMessage(MfaEnrollment.Message.SubmittedCode()));
    expect(
      update(
        submitted,
        enrollmentMessage(
          MfaEnrollment.Message.FailedActivateMfa({
            visit: VISIT,
            requestNumber: 2,
            failure: "Unauthorized",
          }),
        ),
      ).outMessage,
    ).toEqual(OutMessage.RequiredSignIn());
    const disabling = send(
      disabled(),
      disablingMessage(MfaDisabling.Message.ClickedDisable()),
      disablingMessage(MfaDisabling.Message.UpdatedCode({ value: "654321" })),
      disablingMessage(MfaDisabling.Message.SubmittedCode()),
    );
    const unauthorized = update(
      disabling,
      disablingMessage(
        MfaDisabling.Message.FailedDisableMfa({
          visit: VISIT,
          requestNumber: 1,
          failure: "Unauthorized",
        }),
      ),
    ).model;
    const closed = update(send(unauthorized, disablingDialogPaintedClosing), disablingDialogClosed);
    expect(closed.outMessage).toEqual(OutMessage.RequiredSignIn());
    expect(isDialogVisible(closed.model.disabling.confirmation.dialog)).toBe(false);
  });

  test("リカバリーコードを出している間に閉じる要求が来ても、有効化の処理中は捨てる", () => {
    const submitted = send(verifying(), enrollmentMessage(MfaEnrollment.Message.SubmittedCode()));
    const closeRequested = update(
      submitted,
      enrollmentMessage(
        MfaEnrollment.Message.GotDialogMessage({ message: { _tag: "RequestedClose" } }),
      ),
    ).model;
    expect(closeRequested.enrollment.dialog).toEqual(submitted.enrollment.dialog);
  });
});

describe("登録と状態の取得の失敗", () => {
  test("登録が拒まれると、MFA の画面どうしで同じ文言を dialog に出す", () => {
    story(
      update,
      given(disabled()),
      message(enrollmentMessage(MfaEnrollment.Message.ClickedEnable())),
      ...FIRST_DIALOG_OPENING,
      Command.resolve(
        MfaEnrollment.EnrollMfa,
        MfaEnrollment.Message.FailedEnrollMfa({
          visit: VISIT,
          requestNumber: 1,
          failure: "AlreadyEnabled",
        }),
      ),
      model((next) => {
        expect(next.enrollment.step).toEqual({
          _tag: "Failed",
          message: "多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。",
        });
      }),
    );
  });

  test("登録の後に QR を描き、描けなければ描けなかった状態にする", () => {
    story(
      update,
      given(disabled()),
      message(enrollmentMessage(MfaEnrollment.Message.ClickedEnable())),
      ...FIRST_DIALOG_OPENING,
      Command.resolve(
        MfaEnrollment.EnrollMfa,
        MfaEnrollment.Message.SucceededEnrollMfa({
          visit: VISIT,
          requestNumber: 1,
          enrollment: ENROLLMENT,
        }),
      ),
      Command.resolve(
        MfaEnrollment.DrawQrCode,
        MfaEnrollment.Message.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
      ),
      model((next) => {
        expect(next.enrollment.step._tag).toBe("Scan");
        expect(next.enrollment.qrCode._tag).toBe("Unavailable");
      }),
    );
  });

  test("QR を描けたら、その画像を伏せたまま持つ", () => {
    story(
      update,
      given(disabled()),
      message(enrollmentMessage(MfaEnrollment.Message.ClickedEnable())),
      ...FIRST_DIALOG_OPENING,
      Command.resolve(
        MfaEnrollment.EnrollMfa,
        MfaEnrollment.Message.SucceededEnrollMfa({
          visit: VISIT,
          requestNumber: 1,
          enrollment: ENROLLMENT,
        }),
      ),
      Command.resolve(
        MfaEnrollment.DrawQrCode,
        MfaEnrollment.Message.SucceededDrawQrCode({
          enrollmentId: ENROLLMENT.enrollmentId,
          dataUrl: Redacted.make("data:image/png;base64,AAAA"),
        }),
      ),
      model((next) => {
        expect(next.enrollment.qrCode._tag).toBe("Drawn");
        expect(JSON.stringify(next.enrollment.qrCode)).not.toContain("base64");
      }),
    );
  });

  test("読み直しが失敗すると状態を残し、再読み込みの案内を出す", () => {
    story(
      update,
      given({ ...disabled(), refreshNumber: 1 }),
      message(
        Message.FailedLoadSecuritySettings({
          visit: VISIT,
          refreshNumber: 1,
          failure: "Unexpected",
          maybeTexts: Option.some({
            doneText: "多要素認証 (MFA) を無効にしました。",
            actionText: "多要素認証 (MFA) を無効にしました",
          }),
        }),
      ),
      model((next) => {
        expect(next.mfa._tag).toBe("Disabled");
      }),
      expectOutMessage(
        OutMessage.Notified({
          tone: "Error",
          text: "多要素認証 (MFA) を無効にしましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
        }),
      ),
    );
  });

  test("古い画面の状態の応答は、今の画面を変えない", () => {
    story(
      update,
      given(init(VISIT).model),
      message(
        Message.SucceededLoadSecuritySettings({
          passkeyList: { _tag: "Loading" },
          visit: VISIT - 1,
          refreshNumber: 0,
          mfa: { _tag: "Disabled" },
          maybeTexts: Option.none(),
        }),
      ),
      model((next) => {
        expect(next.mfa._tag).toBe("Loading");
      }),
    );
  });
});

describe("パスキーを変えた後の読み直しの失敗", () => {
  const PASSKEY = {
    id: "passkey-1",
    createdAt: DateTime.makeUnsafe("2026-03-04T03:00:00.000Z"),
    maybeLastUsedAt: Option.none(),
    providerName: "パスキー",
  };

  const reloadedAfter = (current: Model, message: Message) => {
    const command = (update(current, message).commands ?? []).find(
      ({ name }) => name === LoadSecuritySettings.name,
    );
    return command?.args;
  };

  test("登録と削除の後の読み直しが失敗した時に出す文言を、読み直しに添える", () => {
    const registering = send(disabled(), passkeyMessage(PasskeySettings.Message.ClickedRegister()));
    expect(
      reloadedAfter(
        registering,
        passkeyMessage(
          PasskeySettings.Message.SucceededRegisterPasskey({ visit: VISIT, requestNumber: 1 }),
        ),
      ),
    ).toMatchObject({ maybeTexts: Option.some({ actionText: "パスキーを登録しました" }) });
    const closing = send(
      disabled(),
      passkeyMessage(PasskeySettings.Message.ClickedDelete({ passkey: PASSKEY })),
      passkeyMessage(PasskeySettings.Message.ClickedConfirmDeletion()),
      passkeyMessage(
        PasskeySettings.Message.SucceededDeletePasskey({ visit: VISIT, requestNumber: 1 }),
      ),
      passkeyDialogPaintedClosing,
    );
    expect(reloadedAfter(closing, passkeyDialogClosed)).toMatchObject({
      maybeTexts: Option.some({ actionText: "パスキーを削除しました" }),
    });
  });
});

describe("パスキーの登録の結果を画面に返す", () => {
  const registering = (): Model =>
    send(disabled(), passkeyMessage(PasskeySettings.Message.ClickedRegister()));

  test("登録できると一覧と MFA を読み直し、読めたら登録した旨を知らせる", () => {
    const registered = update(
      registering(),
      passkeyMessage(
        PasskeySettings.Message.SucceededRegisterPasskey({ visit: VISIT, requestNumber: 1 }),
      ),
    );
    expect(registered.commands).toMatchObject([
      {
        name: LoadSecuritySettings.name,
        args: {
          refreshNumber: 1,
          maybeTexts: Option.some({ doneText: "パスキーを登録しました。" }),
        },
      },
    ]);
  });

  test("登録に失敗すると、その文言を error で知らせる", () => {
    const failed = update(
      registering(),
      passkeyMessage(
        PasskeySettings.Message.FailedRegisterPasskey({
          visit: VISIT,
          requestNumber: 1,
          failure: "PasskeyAlreadyRegistered",
        }),
      ),
    );
    expect(failed.outMessage).toEqual(
      OutMessage.Notified({ tone: "Error", text: "このパスキーはすでに登録されています。" }),
    );
  });

  test("登録の途中で session が切れると、ログインし直しを頼む", () => {
    const expired = update(
      registering(),
      passkeyMessage(
        PasskeySettings.Message.FailedRegisterPasskey({
          visit: VISIT,
          requestNumber: 1,
          failure: "Unauthorized",
        }),
      ),
    );
    expect(expired.outMessage).toEqual(OutMessage.RequiredSignIn());
  });
});

describe("パスキーの削除の結果を画面に返す", () => {
  const PASSKEY = {
    id: "passkey-1",
    createdAt: DateTime.makeUnsafe("2026-03-04T03:00:00.000Z"),
    maybeLastUsedAt: Option.none(),
    providerName: "パスキー",
  };

  test("削除できると、dialog が閉じ切ってから一覧と MFA を読み直し、読めたら削除した旨を知らせる", () => {
    const deleting = send(
      disabled(),
      passkeyMessage(PasskeySettings.Message.ClickedDelete({ passkey: PASSKEY })),
      passkeyMessage(PasskeySettings.Message.ClickedConfirmDeletion()),
    );
    const succeeded = passkeyMessage(
      PasskeySettings.Message.SucceededDeletePasskey({ visit: VISIT, requestNumber: 1 }),
    );
    expect(loadsSettings(deleting, succeeded)).toBe(false);
    const closed = update(
      send(deleting, succeeded, passkeyDialogPaintedClosing),
      passkeyDialogClosed,
    );
    expect(
      (closed.commands ?? []).find((command) => command.name === LoadSecuritySettings.name),
    ).toMatchObject({
      args: {
        refreshNumber: 1,
        maybeTexts: Option.some({ doneText: "パスキーを削除しました。" }),
      },
    });
  });
});
