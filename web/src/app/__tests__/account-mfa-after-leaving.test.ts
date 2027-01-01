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

const ENROLL = "POST /api/account/mfa/enroll";
const ACTIVATE = "POST /api/account/mfa/activate";
const DISABLE = "POST /api/account/mfa/disable";
const DIALOG = HtmlLocator.role("dialog");
const CODE = HtmlLocator.label("確認コード");
const TITLE = heading("多要素認証 (MFA)");

const statusOf = (enabled: boolean) =>
  answer({ enabled, recovery_codes_remaining: enabled ? 8 : 0 });

const enrolling = ({ ui }: AccountApp) => ui.click(button("有効にする"));

const enabling = ({ ui }: AccountApp) =>
  Effect.gen(function* () {
    yield* ui.click(button("有効にする"));
    yield* ui.click(button("次へ"));
    yield* ui.type(CODE, "123456");
    yield* ui.click(Locator.inside(DIALOG, button("有効にする")));
  });

const disabling = ({ ui }: AccountApp) =>
  Effect.gen(function* () {
    yield* ui.click(button("無効にする"));
    yield* ui.type(CODE, "654321");
    yield* ui.click(Locator.inside(DIALOG, button("無効にする")));
  });

const ENROLLMENT = {
  enrollment_id: "enrollment-1",
  totp_uri: "otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP",
  recovery_codes: ["aaaaa-11111"],
};

const HOW_TO_GET_RECOVERY_CODES = Locator.text("リカバリーコードを表示できませんでした");

const returningWhile = Effect.fnUntraced(function* (
  request: string,
  wasEnabled: boolean,
  operate: (app: AccountApp) => ReturnType<typeof enabling>,
) {
  const app = yield* openAccountApp(
    SECURITY,
    accountWire({ [MFA_STATUS]: statusOf(wasEnabled), [ENROLL]: answer(ENROLLMENT) }),
  );
  const sent = app.hold(request);
  yield* operate(app);
  yield* app.visit("/account");
  yield* app.visit(SECURITY);
  return { app, sent };
});

describe("「戻る」「進む」で作り直したセキュリティの page", () => {
  it("前の page で始めた登録の応答が届くまで状態を出さず、届いても dialog に出さず、この page の要求の応答は出す", function* () {
    const { app, sent } = yield* returningWhile(ENROLL, false, enrolling);
    const scanning = Locator.text("認証アプリで QR コードを読み取ってください。");
    yield* app.ui.misses(TITLE);
    yield* sent.answer(Response.json(ENROLLMENT));
    yield* app.ui.sees(TITLE);
    yield* app.ui.misses(DIALOG);
    yield* enrolling(app);
    yield* app.ui.sees(DIALOG);
    yield* app.ui.misses(scanning);
    yield* sent.answer(Response.json(ENROLLMENT));
    yield* app.ui.sees(scanning);
  });

  it.each([
    ["無効化の成功", true, answer({ ok: true }), "無効"],
    ["無効化の失敗", false, refused("InvalidCode"), "有効"],
  ] as const)(
    "前の page で送った%sが届くまで状態を出さず、届いた後の状態だけを出す",
    function* ([, isDisabled, reply, shown]) {
      const { app, sent } = yield* returningWhile(DISABLE, true, disabling);
      yield* app.ui.misses(TITLE);
      expect(app.api.countOf(MFA_STATUS)).toBe(1);
      app.api.on(MFA_STATUS, statusOf(!isDisabled));
      yield* sent.answer(reply);
      yield* app.ui.sees(TITLE, Locator.text(shown, { exact: true }));
      yield* app.ui.misses(DIALOG, Locator.text("入力されたコードが正しくありません。"));
    },
  );

  it("前の page で送った有効化が成功すると、有効と出し、見せられなかったリカバリーコードの控え方を知らせる", function* () {
    const { app, sent } = yield* returningWhile(ACTIVATE, false, enabling);
    app.api.on(MFA_STATUS, statusOf(true));
    yield* sent.answer(Response.json({ ok: true }));
    yield* app.ui.sees(TITLE, Locator.text("有効", { exact: true }), HOW_TO_GET_RECOVERY_CODES);
  });

  it("page を離れずに有効にすると、控え方の知らせは出ない", function* () {
    const app = yield* openAccountApp(
      SECURITY,
      accountWire({
        [MFA_STATUS]: statusOf(false),
        [ENROLL]: answer(ENROLLMENT),
        [ACTIVATE]: answer({ ok: true }),
      }),
    );
    yield* enabling(app);
    yield* app.ui.sees(Locator.text("aaaaa-11111"));
    yield* app.ui.misses(HOW_TO_GET_RECOVERY_CODES);
  });
});
