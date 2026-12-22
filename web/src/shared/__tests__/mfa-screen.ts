import { Effect, Redacted } from "effect";
import { HtmlLocator, type HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

export type OperatedPlay = Pick<
  HtmlPlay.HtmlPlay<unknown, never, unknown, unknown>,
  "click" | "type"
>;

export const SECRET = "JBSWY3DPEHPK3PXP";

export const ENROLLMENT = {
  enrollmentId: "enrollment-1",
  totpUri: Redacted.make(`otpauth://totp/taimei:me?secret=${SECRET}`),
  recoveryCodes: Redacted.make(["aaaaa-11111", "bbbbb-22222"]),
};

export const ENROLLMENT_ANSWER = {
  enrollment_id: ENROLLMENT.enrollmentId,
  totp_uri: Redacted.value(ENROLLMENT.totpUri),
  recovery_codes: [...Redacted.value(ENROLLMENT.recoveryCodes)],
};

export const QR_STEP_TEXT =
  "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。";

export const button = (name: string) => HtmlLocator.role("button", { name });

export const ENABLE = button("有効にする");
export const DISABLE = button("無効にする");
export const NEXT = button("次へ");
export const BACK = button("戻る");
export const CLOSE = button("閉じる");
export const CANCEL = button("キャンセル");
export const CODE_INPUT = HtmlLocator.label("確認コード");
export const TITLE = HtmlLocator.role("heading", { name: "多要素認証 (MFA) を有効にする" });
export const COPY_SECRET = button("secret をコピー");
export const COPIED = Locator.text("コピーしました");
export const NOT_COPIED = Locator.text("コピーできませんでした");
export const COPY_CODES = button("リカバリーコードをコピー");
export const CLOSE_AFTER_SAVING = button("控えたので閉じる");
export const INVALID_CODE_TEXT = "入力されたコードが正しくありません。";

const DIALOG = HtmlLocator.role("dialog");

export const SUBMIT_ENABLE = Locator.inside(DIALOG, ENABLE);
export const SUBMIT_DISABLE = Locator.inside(DIALOG, DISABLE);

export const submitCode = (play: OperatedPlay, code: string) =>
  Effect.gen(function* () {
    yield* play.click(NEXT);
    yield* play.type(CODE_INPUT, code);
    yield* play.click(SUBMIT_ENABLE);
  });
