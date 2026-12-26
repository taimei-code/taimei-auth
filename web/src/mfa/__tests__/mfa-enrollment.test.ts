import { afterAll, describe, expect } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { toDataURL } from "qrcode";

import { recordingClipboard, restoreClipboard } from "../../shared/__tests__/fake-clipboard";
import {
  ALERT,
  answer,
  button,
  failureNamed,
  it,
  networkDown,
  refused,
  type Reply,
  responseLimitPasses,
  screenOf,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { MfaEnrollment, MfaEnrollmentEvents } from "../mfa-enrollment";
import { mfaServices } from "./mfa-services";

const ENROLL = "POST /api/account/mfa/enroll";
const ACTIVATE = "POST /api/account/mfa/activate";

const SECRET = "JBSWY3DPEHPK3PXP";
const RENEWED_SECRET = "AAAABBBBCCCCDDDD";
const totpUriOf = (secret: string) => `otpauth://totp/taimei:me?secret=${secret}`;
const ENROLLMENT = {
  enrollment_id: "enrollment-1",
  totp_uri: totpUriOf(SECRET),
  recovery_codes: ["aaaaa-11111", "bbbbb-22222"],
};

const DIALOG = HtmlLocator.role("dialog");
const TITLE = HtmlLocator.role("heading", { name: "多要素認証 (MFA) を有効にする" });
const ENABLE = button("有効にする");
const SUBMIT = Locator.inside(DIALOG, ENABLE);
const NEXT = button("次へ");
const BACK = button("戻る");
const CLOSE = button("閉じる");
const CLOSE_AFTER_SAVING = button("控えたので閉じる");
const COPY_SECRET = button("secret をコピー");
const COPY_CODES = button("リカバリーコードをコピー");
const CODE_INPUT = HtmlLocator.label("確認コード");
const FORM = Locator.tag("form");
const CODE_ERROR = Locator.attr("id", "mfa-enroll-code-error");
const QR = HtmlLocator.role("img", { name: "認証アプリで読み取る QR コード" });
const COPIED = Locator.text("コピーしました");
const ENTER_SECRET_BY_HAND = Locator.text(
  "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。",
  { exact: true },
);
const ENROLL_PURPOSE = Locator.text(
  "認証アプリを登録すると、ログイン時に確認コードの入力を求めます。",
);
const FIRST_RECOVERY_CODE = Locator.text("aaaaa-11111");

const GENERIC_FAILURE = "処理に失敗しました。しばらく待ってからもう一度お試しください。";
const ALREADY_ENABLED = "多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。";
const ENROLLMENT_CHANGED = "登録情報が更新されました。もう一度登録を開始してください。";
const RATE_LIMITED = "操作の回数が上限に達しました。しばらく待ってからもう一度お試しください。";

const LEAVING = [
  ["Unauthorized", MfaEnrollmentEvents.RequiredSignIn()],
  ["ReauthenticationRequired", MfaEnrollmentEvents.RequiredReauthentication()],
] as const;

const openEnrollment = Effect.fnUntraced(function* (enroll: Reply = answer(ENROLLMENT)) {
  const api = wire({ [ENROLL]: enroll, [ACTIVATE]: answer({ ok: true }) });
  const play = yield* HtmlPlay.make(MfaEnrollment.pipe(Component.provide(mfaServices(api))), {
    showsOpener: true,
  });
  const opened = yield* screenOf(Effect.succeed(play), api);
  return { ...opened, log: play.root.log, heldStep: () => play.root.model()?.step._tag };
});

const scanning = Effect.fnUntraced(function* (enroll?: Reply) {
  const opened = yield* openEnrollment(enroll);
  yield* opened.ui.click(ENABLE);
  return opened;
});

const verifying = Effect.fnUntraced(function* () {
  const opened = yield* scanning();
  yield* opened.ui.click(NEXT);
  return opened;
});

type Opened = Effect.Success<ReturnType<typeof verifying>>;

const submit = Effect.fnUntraced(function* ({ ui }: Opened, code: string = "123456") {
  yield* ui.type(CODE_INPUT, code);
  yield* ui.click(SUBMIT);
});

const activated = Effect.fnUntraced(function* () {
  const opened = yield* verifying();
  yield* submit(opened);
  return opened;
});

const closeAndReopen = Effect.fnUntraced(function* ({ ui }: Opened) {
  yield* ui.click(CLOSE);
  yield* ui.finishClosingDialog;
  yield* ui.click(ENABLE);
});

describe("MFA の有効化の QR の段階", () => {
  it("登録の応答を待つ間は題名と説明と読み込み中を出して閉じられず、開く操作を重ねても登録は 1 回だけ送る", function* () {
    const { ui, api } = yield* openEnrollment();
    const enroll = api.hold(ENROLL);
    yield* ui.misses(TITLE);
    yield* ui.clickTwiceAtOnce(ENABLE);
    yield* ui.sees(TITLE, ENROLL_PURPOSE);
    yield* ui.expect(HtmlLocator.role("status")).toHaveText("読み込み中…");
    yield* ui.expect(CLOSE).toBeDisabled();
    expect(api.countOf(ENROLL)).toBe(1);
    yield* enroll.answer(Response.json(ENROLLMENT));
    yield* ui.sees(ENTER_SECRET_BY_HAND);
  });

  it("登録の totp_uri を幅 192 px の QR コードにした画像と、secret を出す", function* () {
    const { ui } = yield* scanning();
    const dataUrl = yield* Effect.promise(() =>
      toDataURL(ENROLLMENT.totp_uri, { width: 192, margin: 1 }),
    );
    yield* ui.expect(QR).toHaveAttributes({ src: dataUrl, width: "192", height: "192" });
    yield* ui.sees(ENTER_SECRET_BY_HAND, Locator.text(SECRET), COPY_SECRET);
  });

  it.each([
    ["otpauth://totp/taimei:me"],
    ["not a url"],
  ])("totp_uri が %s で secret を読めないと、「—」を出してコピーのボタンを出さない", function* ([
    totpUri,
  ]) {
    const { ui } = yield* scanning(answer({ ...ENROLLMENT, totp_uri: totpUri }));
    yield* ui.sees(Locator.text("—", { exact: true }));
    yield* ui.misses(COPY_SECRET);
  });

  it("totp_uri が QR コードに収まらないと、secret を手入力する案内を出し、次へ進める", function* () {
    const totpUri = `otpauth://totp/me?secret=${"A".repeat(10_000)}`;
    const { ui } = yield* scanning(answer({ ...ENROLLMENT, totp_uri: totpUri }));
    yield* ui.sees(
      Locator.text(
        "QR コードを表示できませんでした。下の secret を認証アプリに手入力してください。",
      ),
    );
    yield* ui.misses(QR);
    yield* ui.click(NEXT);
    yield* ui.sees(CODE_INPUT);
  });

  it("コピーのボタンは secret と改行区切りのリカバリーコードを書き、結果は次の段に持ち越さない", function* () {
    const written = recordingClipboard();
    const opened = yield* scanning();
    yield* opened.ui.click(COPY_SECRET);
    yield* opened.ui.sees(COPIED);
    yield* opened.ui.click(NEXT);
    yield* opened.ui.click(BACK);
    yield* opened.ui.misses(COPIED);
    yield* opened.ui.click(COPY_SECRET);
    yield* opened.ui.click(NEXT);
    yield* submit(opened);
    yield* opened.ui.misses(COPIED);
    yield* opened.ui.click(COPY_CODES);
    expect(written).toEqual([SECRET, SECRET, "aaaaa-11111\nbbbbb-22222"]);
  });

  afterAll(restoreClipboard);
});

describe("MFA の登録の失敗", () => {
  it.each([
    ["AlreadyEnabled", refused("AlreadyEnabled"), ALREADY_ENABLED],
    ["EnrollmentChanged", refused("EnrollmentChanged"), ENROLLMENT_CHANGED],
    ["RateLimited", refused("RateLimited"), RATE_LIMITED],
    ["応答の無い失敗", networkDown, GENERIC_FAILURE],
  ])("%s では理由を alert で出し、閉じて開き直すと登録をやり直す", function* ([, enroll, text]) {
    const opened = yield* scanning(enroll);
    yield* opened.ui.expect(ALERT).toHaveText(text);
    yield* closeAndReopen(opened);
    expect(opened.api.countOf(ENROLL)).toBe(2);
    expect(opened.emitted).toEqual([]);
  });

  it("応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
    const { ui, api } = yield* openEnrollment();
    api.hold(ENROLL);
    yield* ui.click(ENABLE);
    yield* responseLimitPasses;
    yield* ui.expect(ALERT).toHaveText(TIMED_OUT);
  });

  it.each(LEAVING)("%s なら、文言を出さずに親へ知らせる", function* ([tag, event]) {
    const { ui, emitted } = yield* scanning(failureNamed(tag));
    yield* ui.misses(ALERT);
    expect(emitted).toEqual([event]);
  });
});

describe("MFA の有効化の確認コード", () => {
  it("整えると空になるコードは送らず、入力を促して欄へ focus し、入力すると文言を消す", function* () {
    const opened = yield* verifying();
    const required = Locator.text("確認コードを入力してください。");
    yield* submit(opened, " - ");
    yield* opened.ui.sees(required);
    yield* opened.ui.expect(CODE_INPUT).toBeFocused();
    yield* opened.ui.enabled(SUBMIT);
    expect(opened.api.countOf(ACTIVATE)).toBe(0);
    yield* opened.ui.type(CODE_INPUT, "1");
    yield* opened.ui.misses(required);
  });

  it("整えたコードと登録の id を 1 回だけ送り、送っている間は入力と戻ると閉じるを受けない", function* () {
    const opened = yield* verifying();
    const { ui, api } = opened;
    api.hold(ACTIVATE);
    yield* ui.type(CODE_INPUT, " １２３-４５６ ");
    yield* ui.submit(FORM);
    yield* ui.submit(FORM);
    expect(api.countOf(ACTIVATE)).toBe(1);
    expect(api.bodyOf(ACTIVATE)).toEqual({ code: "123456", enrollment_id: "enrollment-1" });
    yield* ui.expect(CODE_INPUT).toBeDisabled();
    yield* ui.blocked(BACK, SUBMIT);
    yield* ui.expect(CLOSE).toBeDisabled();
  });

  it("戻ると QR の段階に出て、次へ進むと確認コードの欄は空から始まる", function* () {
    const { ui } = yield* verifying();
    yield* ui.type(CODE_INPUT, "123456");
    yield* ui.click(BACK);
    yield* ui.sees(Locator.text(SECRET));
    yield* ui.click(NEXT);
    yield* ui.expect(CODE_INPUT).toHaveValue("");
  });

  it.each([
    ["InvalidCode", "入力されたコードが正しくありません。"],
    [
      "Locked",
      "試行回数が上限に達したか、確認を一時的に受け付けられません。15 分ほど経ってからやり直してください。",
    ],
    ["EnrollmentChanged", ENROLLMENT_CHANGED],
    ["AlreadyEnabled", ALREADY_ENABLED],
    ["RateLimited", RATE_LIMITED],
    ["Unexpected", GENERIC_FAILURE],
  ])("有効化が %s で失敗すると、理由を出して欄へ focus する", function* ([tag, text]) {
    const opened = yield* verifying();
    opened.api.on(ACTIVATE, failureNamed(tag));
    yield* submit(opened);
    yield* opened.ui.expect(CODE_ERROR).toHaveText(text);
    yield* opened.ui.expect(CODE_INPUT).toBeFocused();
    yield* opened.ui.enabled(SUBMIT, BACK);
    expect(opened.emitted).toEqual([]);
  });

  it("有効化の応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
    const opened = yield* verifying();
    opened.api.hold(ACTIVATE);
    yield* submit(opened);
    yield* responseLimitPasses;
    yield* opened.ui.expect(CODE_ERROR).toHaveText(TIMED_OUT);
  });

  it.each(LEAVING)("有効化が %s なら、dialog を残して親へ知らせる", function* ([tag, event]) {
    const opened = yield* verifying();
    opened.api.on(ACTIVATE, failureNamed(tag));
    yield* submit(opened);
    yield* opened.ui.sees(TITLE);
    expect(opened.emitted).toEqual([event]);
  });
});

describe("MFA の有効化の dialog の開き直し", () => {
  it("確認コードが違って閉じた後は、同じ登録の QR の段階から続き、登録をやり直さない", function* () {
    const opened = yield* verifying();
    opened.api.on(ACTIVATE, refused("InvalidCode"));
    yield* submit(opened);
    yield* closeAndReopen(opened);
    yield* opened.ui.sees(QR, Locator.text(SECRET));
    expect(opened.api.countOf(ENROLL)).toBe(1);
  });

  it("登録情報が更新された失敗の後は、戻ると前の QR の段階が出て、開き直すと登録をやり直して新しい secret を出す", function* () {
    const opened = yield* verifying();
    opened.api.on(ACTIVATE, refused("EnrollmentChanged"));
    yield* submit(opened);
    yield* opened.ui.click(BACK);
    yield* opened.ui.sees(Locator.text(SECRET));
    const again = opened.api.hold(ENROLL);
    yield* closeAndReopen(opened);
    yield* opened.ui.misses(Locator.text(SECRET));
    yield* again.answer(Response.json({ ...ENROLLMENT, totp_uri: totpUriOf(RENEWED_SECRET) }));
    yield* opened.ui.sees(Locator.text(RENEWED_SECRET));
    expect(opened.api.countOf(ENROLL)).toBe(2);
  });
});

describe("MFA を有効にした後のリカバリーコード", () => {
  it("保管の説明と注意と全てのコードを出し、閉じるまで親に知らせない", function* () {
    const { ui, emitted } = yield* activated();
    yield* ui.sees(
      Locator.text("リカバリーコードを安全な場所に保管してください。"),
      Locator.text(
        "このダイアログを閉じると再表示できません。認証アプリを使えなくなった時の唯一の ログイン手段なので、必ず控えてから閉じてください。",
      ),
    );
    yield* ui.misses(ENROLL_PURPOSE);
    yield* ui.expect(HtmlLocator.role("list")).toHaveText("aaaaa-11111bbbbb-22222");
    expect(emitted).toEqual([]);
  });

  it.each([
    ["「閉じる」", ({ ui }: Opened) => ui.click(CLOSE)],
    [
      "「控えたので閉じる」の 2 回の click ",
      ({ ui }: Opened) => ui.clickTwiceAtOnce(CLOSE_AFTER_SAVING),
    ],
  ] as const)("%sで閉じると有効にしたことを 1 回だけ知らせ、閉じ終わるとコードを手放し、開き直すと新しく登録する", function* ([
    ,
    close,
  ]) {
    const opened = yield* activated();
    yield* close(opened);
    yield* opened.ui.misses(TITLE);
    expect(opened.emitted).toEqual([MfaEnrollmentEvents.ClosedAfterEnabling()]);
    expect(opened.heldStep()).toBe("RecoveryCodes");
    yield* opened.ui.finishClosingDialog;
    expect(opened.heldStep()).toBe("Starting");
    yield* opened.ui.click(ENABLE);
    expect(opened.api.countOf(ENROLL)).toBe(2);
  });

  it("page が開くボタンを出さなくした後も、開いている dialog とコードとコピーのボタンは残る", function* () {
    const { ui, setProps } = yield* activated();
    yield* setProps({ showsOpener: false });
    yield* ui.sees(TITLE, FIRST_RECOVERY_CODE, COPY_CODES);
    yield* ui.click(CLOSE_AFTER_SAVING);
    yield* ui.misses(TITLE, ENABLE);
  });

  it("secret とリカバリーコードと QR の画像は、画面の更新の記録に平文で残らない", function* () {
    const { log } = yield* activated();
    const recorded = JSON.stringify(log());
    expect(recorded).toContain("enrollment-1");
    expect(recorded).not.toContain(SECRET);
    expect(recorded).not.toContain("aaaaa-11111");
    expect(recorded).not.toContain("base64");
  });
});
