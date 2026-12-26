import { expect, test } from "bun:test";
import { Exit, Schema } from "effect";
import { SignedIn } from "../../spa-contract-schemas";
import { MfaEnrollment, MfaStatus } from "../mfa-contract";

const enrollment = {
  totp_uri: "otpauth://totp/x?secret=A",
  enrollment_id: "e1",
  recovery_codes: ["c1"],
};

test.each<[string, Schema.ConstraintDecoder<unknown>, unknown, boolean]>([
  ["登録の応答がどれも空でない", MfaEnrollment, enrollment, true],
  ["登録の応答の totp_uri が空", MfaEnrollment, { ...enrollment, totp_uri: "" }, false],
  ["登録の応答の enrollment_id が空", MfaEnrollment, { ...enrollment, enrollment_id: "" }, false],
  ["登録の応答の recovery_codes が空", MfaEnrollment, { ...enrollment, recovery_codes: [] }, false],
  ["チャレンジの通過の redirect_url が空でない", SignedIn, { redirect_url: "/account" }, true],
  ["チャレンジの通過の redirect_url が空 (今の URL に戻る)", SignedIn, { redirect_url: "" }, false],
  [
    "状態のリカバリーコードの残りが有限でない",
    MfaStatus,
    { enabled: true, recovery_codes_remaining: Number.POSITIVE_INFINITY },
    false,
  ],
])("%sと decode の可否が決まる", (_, schema, value, decodes) => {
  expect(Exit.isSuccess(Schema.decodeUnknownExit(schema)(value))).toBe(decodes);
});
