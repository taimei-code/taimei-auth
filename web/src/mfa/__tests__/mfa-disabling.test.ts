import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  answer,
  button,
  failureNamed,
  it,
  refused,
  responseLimitPasses,
  screenOf,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { MfaDisabling, MfaDisablingEvents } from "../mfa-disabling";
import { pageServices } from "../../shared/__tests__/page-services";

const DISABLE_MFA = "POST /api/account/mfa/disable";

const DIALOG = HtmlLocator.role("dialog", { name: "多要素認証 (MFA) を無効にする" });
const DISABLE = button("無効にする");
const SUBMIT = Locator.inside(HtmlLocator.role("dialog"), DISABLE);
const CANCEL = button("キャンセル");
const CLOSE = button("閉じる");
const USE_RECOVERY = button("リカバリーコードを使う");
const USE_TOTP = button("認証アプリの確認コードを使う");
const CODE_INPUT = HtmlLocator.label("確認コード");
const RECOVERY_INPUT = HtmlLocator.label("リカバリーコード");
const FORM = Locator.tag("form");
const CODE_ERROR = Locator.attr("id", "mfa-disable-code-error");

const INVALID_CODE = "入力されたコードが正しくありません。";

const openDisabling = Effect.fnUntraced(function* () {
  const api = wire({ [DISABLE_MFA]: answer({ ok: true }) });
  return yield* screenOf(
    HtmlPlay.make(MfaDisabling.pipe(Component.provide(pageServices(api))), {
      showsOpener: true,
    }),
    api,
  );
});

const confirming = Effect.fnUntraced(function* () {
  const opened = yield* openDisabling();
  yield* opened.ui.click(DISABLE);
  return opened;
});

type Opened = Effect.Success<ReturnType<typeof confirming>>;

const submit = Effect.fnUntraced(function* ({ ui }: Opened) {
  yield* ui.type(CODE_INPUT, "123456");
  yield* ui.click(SUBMIT);
});

describe("MFA の無効化の dialog", () => {
  it("題名と説明と、OTP の自動入力の属性を持つ確認コードの欄を出す", function* () {
    const { ui } = yield* confirming();
    yield* ui.sees(
      DIALOG,
      Locator.text(
        "無効にすると、ログイン時の確認コードの入力が不要になります。本人確認のため、現在の確認コードまたはリカバリーコードを入力してください。",
      ),
      Locator.text("認証アプリに表示されている 6 桁の数字を入力してください。"),
    );
    yield* ui
      .expect(CODE_INPUT)
      .toHaveAttributes({ autocomplete: "one-time-code", inputmode: "numeric" });
  });

  it("リカバリーコードとの切り替えは、欄を空にして誤りを消し、文字のキーボードにする", function* () {
    const { ui } = yield* confirming();
    yield* ui.type(CODE_INPUT, "123");
    yield* ui.click(USE_RECOVERY);
    yield* ui.expect(RECOVERY_INPUT).toHaveAttributes({ inputmode: "text" });
    yield* ui.expect(RECOVERY_INPUT).toHaveValue("");
    yield* ui.misses(CODE_INPUT);
    yield* ui.click(SUBMIT);
    yield* ui.expect(CODE_ERROR).toHaveText("リカバリーコードを入力してください。");
    yield* ui.click(USE_TOTP);
    yield* ui.expect(CODE_INPUT).toHaveValue("");
    yield* ui.misses(CODE_ERROR);
  });

  it.each([
    ["確認コード", CODE_INPUT, []],
    ["リカバリーコード", RECOVERY_INPUT, [USE_RECOVERY]],
  ] as const)(
    "%sが空のまま送ると、送らずに入力を促して欄へ focus する",
    function* ([name, field, toggles]) {
      const { ui, api } = yield* confirming();
      for (const toggle of toggles) {
        yield* ui.click(toggle);
      }
      yield* ui.click(SUBMIT);
      yield* ui.expect(CODE_ERROR).toHaveText(`${name}を入力してください。`);
      yield* ui.expect(field).toBeFocused();
      expect(api.countOf(DISABLE_MFA)).toBe(0);
    },
  );

  it.each([
    ["確認コード", " １２３-４５６ ", CODE_INPUT, [], { code: "123456", kind: "totp" }],
    [
      "リカバリーコード",
      " abcde－12345 ",
      RECOVERY_INPUT,
      [USE_RECOVERY],
      { code: "abcde-12345", kind: "recovery_code" },
    ],
  ] as const)(
    "%sは整えて送り、成功すると閉じて知らせ、開き直すと空で始まる",
    function* ([, typed, field, toggles, sent]) {
      const { ui, api, emitted } = yield* confirming();
      for (const toggle of toggles) {
        yield* ui.click(toggle);
      }
      yield* ui.type(field, typed);
      yield* ui.click(SUBMIT);
      expect(api.bodyOf(DISABLE_MFA)).toEqual(sent);
      yield* ui.misses(DIALOG);
      expect(emitted).toEqual([MfaDisablingEvents.Disabled()]);
      yield* ui.finishClosingDialog;
      yield* ui.click(DISABLE);
      yield* ui.expect(CODE_INPUT).toHaveValue("");
      expect(emitted).toEqual([MfaDisablingEvents.Disabled()]);
    },
  );

  it("送っている間は入力と切り替えと閉じる操作を受けず、submit を重ねても 1 回だけ送る", function* () {
    const { ui, api } = yield* confirming();
    api.hold(DISABLE_MFA);
    yield* ui.type(CODE_INPUT, "123456");
    yield* ui.submit(FORM);
    yield* ui.submit(FORM);
    expect(api.countOf(DISABLE_MFA)).toBe(1);
    yield* ui.expect(CODE_INPUT).toBeDisabled();
    yield* ui.blocked(USE_RECOVERY, CANCEL, SUBMIT);
    yield* ui.expect(CLOSE).toBeDisabled();
  });

  it.each([
    ["キャンセル", CANCEL],
    ["閉じる", CLOSE],
  ] as const)(
    "「%s」で閉じると何も送らず知らせず、開き直すと空の確認コードから始まる",
    function* ([, close]) {
      const { ui, api, emitted } = yield* confirming();
      yield* ui.click(USE_RECOVERY);
      yield* ui.type(RECOVERY_INPUT, "abcde-12345");
      yield* ui.click(close);
      yield* ui.misses(DIALOG);
      yield* ui.finishClosingDialog;
      yield* ui.click(DISABLE);
      yield* ui.expect(CODE_INPUT).toHaveValue("");
      expect(api.countOf(DISABLE_MFA)).toBe(0);
      expect(emitted).toEqual([]);
    },
  );

  it("page が開くボタンを出さなくした後も、開いている dialog と入力は残り、送れる", function* () {
    const { ui, setProps, emitted } = yield* confirming();
    yield* ui.type(CODE_INPUT, "123456");
    yield* setProps({ showsOpener: false });
    yield* ui.expect(CODE_INPUT).toHaveValue("123456");
    yield* ui.click(SUBMIT);
    yield* ui.misses(DIALOG, DISABLE);
    expect(emitted).toEqual([MfaDisablingEvents.Disabled()]);
  });
});

describe("MFA の無効化の失敗", () => {
  it.each([
    ["InvalidCode", INVALID_CODE],
    [
      "Locked",
      "試行回数が上限に達したか、確認を一時的に受け付けられません。15 分ほど経ってからやり直してください。",
    ],
    ["NotEnabled", "多要素認証 (MFA) は有効になっていません。ページを再読み込みしてください。"],
    ["RateLimited", "操作の回数が上限に達しました。しばらく待ってからもう一度お試しください。"],
    ["Unexpected", "処理に失敗しました。しばらく待ってからもう一度お試しください。"],
  ])("%s で失敗すると、理由を出して欄へ focus し、入力すると消える", function* ([tag, text]) {
    const opened = yield* confirming();
    opened.api.on(DISABLE_MFA, failureNamed(tag));
    yield* submit(opened);
    yield* opened.ui.expect(CODE_ERROR).toHaveText(text);
    yield* opened.ui.expect(CODE_INPUT).toBeFocused();
    yield* opened.ui.enabled(SUBMIT, CANCEL);
    expect(opened.emitted).toEqual([]);
    yield* opened.ui.type(CODE_INPUT, "1");
    yield* opened.ui.misses(CODE_ERROR);
  });

  it("応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
    const opened = yield* confirming();
    opened.api.hold(DISABLE_MFA);
    yield* submit(opened);
    yield* responseLimitPasses;
    yield* opened.ui.expect(CODE_ERROR).toHaveText(TIMED_OUT);
  });

  it("session が切れていたら、開いたままログインを頼む", function* () {
    const opened = yield* confirming();
    opened.api.on(DISABLE_MFA, refused("Unauthorized"));
    yield* submit(opened);
    yield* opened.ui.sees(DIALOG);
    expect([opened.emitted, opened.api.signInRequired()]).toEqual([[], true]);
  });
});
