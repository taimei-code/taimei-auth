import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { answer, button, it, refused } from "../../shared/__tests__/screen";
import {
  type AccountApp,
  accountWire,
  heading,
  MFA_STATUS,
  openAccountApp,
  SECURITY,
} from "./account-app";

const enrolling = ({ ui }: AccountApp) => ui.click(button("有効にする"));

const disabling = ({ ui }: AccountApp) =>
  Effect.gen(function* () {
    yield* ui.click(button("無効にする"));
    yield* ui.type(HtmlLocator.label("確認コード"), "654321");
    yield* ui.click(Locator.inside(HtmlLocator.role("dialog"), button("無効にする")));
  });

const ENROLLMENT = {
  enrollment_id: "enrollment-1",
  totp_uri: "otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP",
  recovery_codes: ["aaaaa-11111"],
};

describe("MFA の dialog は、作り直す前の page の応答を受けない", () => {
  it.each([
    [
      "有効化",
      "POST /api/account/mfa/enroll",
      false,
      enrolling,
      () => Response.json(ENROLLMENT),
      "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。",
    ],
    [
      "無効化の失敗",
      "POST /api/account/mfa/disable",
      true,
      disabling,
      refused("InvalidCode"),
      "入力されたコードが正しくありません。",
    ],
  ])("%sの応答は、「戻る」「進む」で作り直した page の dialog に出ず、その page の要求の応答は出る", function* ([
    ,
    request,
    enabled,
    operate,
    reply,
    shown,
  ]) {
    const status = { enabled, recovery_codes_remaining: enabled ? 8 : 0 };
    const app = yield* openAccountApp(SECURITY, accountWire({ [MFA_STATUS]: answer(status) }));
    const sent = app.hold(request);
    yield* operate(app);
    yield* app.visit("/account");
    yield* app.ui.misses(heading("セキュリティ"));
    yield* app.visit(SECURITY);
    yield* operate(app);
    expect(app.api.countOf(request)).toBe(2);
    yield* sent.answer(reply);
    yield* app.ui.sees(HtmlLocator.role("dialog"));
    yield* app.ui.misses(Locator.text(shown));
    yield* sent.answer(reply);
    yield* app.ui.sees(Locator.text(shown));
  });
});
