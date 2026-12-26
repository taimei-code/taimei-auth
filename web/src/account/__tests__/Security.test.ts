import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  passkeyBrowser,
  REGISTRATION_OPTIONS as CREATION_OPTIONS,
} from "../../shared/__tests__/passkey-browser";
import {
  ALERT,
  answer,
  button,
  it,
  refused,
  type Reply,
  responseLimitPasses,
  type Screen,
  screenOf,
  UNEXPECTED_FAILURE,
  wire,
} from "../../shared/__tests__/screen";
import { passkeyOnWire } from "../../shared/__tests__/wire-rows";
import { MfaChangesInFlight } from "../../mfa/mfa-changes";
import { LeftPageSignal } from "../../shared/left-page-signal";
import { PageEvents } from "../page-contracts";
import { Security } from "../pages/Security";
import { failed, SIGN_IN_REQUIRED, succeeded } from "./account-page";

const STATUS = "GET /api/account/mfa";
const ENROLL = "POST /api/account/mfa/enroll";
const ACTIVATE = "POST /api/account/mfa/activate";
const DISABLE_MFA = "POST /api/account/mfa/disable";
const LIST = "GET /api/account/passkeys";
const REGISTRATION_OPTIONS = "POST /api/account/passkeys/registration-options";
const REGISTER = "POST /api/account/passkeys";
const DELETE = "POST /api/account/passkeys/passkey-1/delete";

const statusOf = (remaining: number | "disabled") =>
  remaining === "disabled"
    ? { enabled: false, recovery_codes_remaining: 0 }
    : { enabled: true, recovery_codes_remaining: remaining };

const PASSKEY = passkeyOnWire(1);

const exact = (text: string) => Locator.text(text, { exact: true });
const inDialog = (name: string) => Locator.inside(HtmlLocator.role("dialog"), button(name));
const ENABLE = button("有効にする");
const DISABLE = button("無効にする");
const REGISTER_PASSKEY = button("登録する");
const DELETE_PASSKEY = HtmlLocator.role("button", { name: /のパスキーを削除$/ });
const MFA_TITLE = HtmlLocator.role("heading", { name: "多要素認証 (MFA)" });
const CODE_INPUT = HtmlLocator.label("確認コード");
const LOADING = HtmlLocator.role("status");
const RECOVERY_CODE = Locator.text("aaaaa-11111");
const SETTING_ROWS = Locator.make("設定の行の一覧", (root) =>
  Locator.all(root, Locator.attr("role", "list")).slice(0, 1),
);
const remainingText = (count: number) => Locator.text(`リカバリーコードの残り: ${count} 個`);

const STATUS_UNAVAILABLE = "多要素認証 (MFA) の設定状態を取得できませんでした。";
const LIST_UNAVAILABLE = "パスキーの一覧を取得できませんでした。";
const TIMED_OUT_NOTE = "応答が時間切れになりました。ページを再読み込みしてください。";
const FEW_CODES =
  "リカバリーコードの残りが少なくなっています。使い切ると、認証アプリを失った時にログインできなくなります (再発行の導線はありません)。";
const NO_CODES =
  "リカバリーコードを使い切りました。認証アプリを使えなくなるとログインできなくなります (再発行の導線はありません)。";

const routes = (mfa: number | "disabled" = "disabled") =>
  wire({
    [STATUS]: answer(statusOf(mfa)),
    [LIST]: answer({ passkeys: [PASSKEY] }),
    [ENROLL]: answer({
      enrollment_id: "enrollment-1",
      totp_uri: "otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP",
      recovery_codes: ["aaaaa-11111"],
    }),
    [ACTIVATE]: answer({ ok: true }),
    [DISABLE_MFA]: answer({ ok: true }),
    [REGISTRATION_OPTIONS]: answer(CREATION_OPTIONS),
    [REGISTER]: answer({ ok: true }),
    [DELETE]: answer({ ok: true }),
  });

const stalled: Reply = () => new Promise<Response>(() => {});

const openSecurity = (api = routes()) =>
  Effect.gen(function* () {
    yield* passkeyBrowser();
    return yield* screenOf(
      HtmlPlay.make(
        Security.pipe(
          Component.provide(
            Layer.mergeAll(api.layer, LeftPageSignal.layer, MfaChangesInFlight.layer),
          ),
        ),
        {},
      ),
      api,
    );
  });

const startEnabling = Effect.fnUntraced(function* ({ ui }: Screen) {
  yield* ui.click(ENABLE);
  yield* ui.click(button("次へ"));
  yield* ui.type(CODE_INPUT, "123456");
});

const startDisabling = Effect.fnUntraced(function* ({ ui }: Screen) {
  yield* ui.click(DISABLE);
  yield* ui.type(CODE_INPUT, "654321");
});

const enableMfa = Effect.fnUntraced(function* (screen: Screen) {
  const statusReads = screen.api.countOf(STATUS);
  yield* startEnabling(screen);
  yield* screen.ui.click(inDialog("有効にする"));
  yield* screen.ui.sees(RECOVERY_CODE);
  expect(screen.api.countOf(STATUS)).toBe(statusReads);
  yield* screen.ui.click(button("控えたので閉じる"));
});

const disableMfa = Effect.fnUntraced(function* (screen: Screen) {
  yield* startDisabling(screen);
  yield* screen.ui.click(inDialog("無効にする"));
});

const registerPasskey = ({ ui }: Screen) => ui.click(REGISTER_PASSKEY);

const deletePasskey = Effect.fnUntraced(function* ({ ui }: Screen) {
  yield* ui.click(DELETE_PASSKEY);
  yield* ui.click(button("削除する"));
});

describe("セキュリティの画面を開く", () => {
  it("MFA の状態とパスキーの一覧を同時に読み、両方が届くと MFA の行の後にパスキーの行を並べる", function* () {
    const api = routes();
    const status = api.hold(STATUS);
    const list = api.hold(LIST);
    const { ui } = yield* openSecurity(api);
    yield* ui.sees(
      HtmlLocator.role("heading", { name: "セキュリティ" }),
      exact("認証方法とセキュリティ設定"),
    );
    yield* ui.expect(LOADING).toHaveText("読み込み中…");
    expect([api.countOf(STATUS), api.countOf(LIST)]).toEqual([1, 1]);
    yield* status.answer(Response.json(statusOf(7)));
    yield* ui.sees(LOADING);
    yield* ui.misses(MFA_TITLE);
    yield* list.answer(Response.json({ passkeys: [PASSKEY] }));
    yield* ui.misses(LOADING);
    yield* ui.expect(SETTING_ROWS).toHaveText(/^多要素認証 \(MFA\).*パスキー/s);
    yield* ui.expect(MFA_TITLE).toHaveAttribute("id", "mfa-title");
    yield* ui.sees(
      exact("認証アプリ (TOTP) を登録すると、ログイン時に確認コードの入力を求めます"),
      remainingText(7),
      exact("登録日 2026/03/04"),
    );
  });

  it.each([
    ["無効", "disabled", /(^| )bg-secondary( |$)/, ENABLE, DISABLE],
    ["有効", 8, /(^| )bg-primary( |$)/, DISABLE, ENABLE],
  ] as const)("MFA が%sの時は、その badge と切り替えのボタンを 1 つだけ出す", function* ([
    label,
    mfa,
    badge,
    shown,
    hidden,
  ]) {
    const { ui } = yield* openSecurity(routes(mfa));
    yield* ui.expect(exact(label)).toHaveAttribute("class", badge);
    yield* ui.sees(shown);
    yield* ui.misses(hidden);
    yield* ui
      .expect(Locator.text("リカバリーコードの残り"))
      .toHaveCount(mfa === "disabled" ? 0 : 1);
  });

  it.each([
    [4, []],
    [3, [FEW_CODES]],
    [0, [NO_CODES]],
  ] as const)("リカバリーコードの残りが %s 個の時の注意を出し分け、控えていない時の手順はいつも出す", function* ([
    remaining,
    shown,
  ]) {
    const { ui } = yield* openSecurity(routes(remaining));
    yield* ui.sees(
      remainingText(remaining),
      exact("控えていない時は、いったん無効にして登録し直すと、新しいコードが表示されます。"),
    );
    for (const warning of [FEW_CODES, NO_CODES]) {
      yield* ui.expect(exact(warning)).toHaveCount(shown.some((each) => each === warning) ? 1 : 0);
    }
  });

  it.each([
    ["失敗の応答で終わる", UNEXPECTED_FAILURE, STATUS_UNAVAILABLE],
    ["時間切れになる", stalled, `${STATUS_UNAVAILABLE}${TIMED_OUT_NOTE}`],
  ])("状態の取得が%s時は、行を出さずに取得できなかった旨を alert で出す", function* ([
    ,
    reply,
    text,
  ]) {
    const api = routes();
    api.on(STATUS, reply);
    const { ui, emitted } = yield* openSecurity(api);
    yield* responseLimitPasses;
    yield* ui.expect(ALERT).toHaveText(text);
    yield* ui.misses(LOADING, MFA_TITLE, REGISTER_PASSKEY);
    expect(emitted).toEqual([]);
  });

  it("session が切れていたら、ログインを頼む", function* () {
    const api = routes();
    api.on(STATUS, refused("Unauthorized"));
    const { emitted } = yield* openSecurity(api);
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });

  it.each([
    ["失敗の応答で終わる", UNEXPECTED_FAILURE, LIST_UNAVAILABLE],
    [
      "登録日時が日時として読めない",
      answer({ passkeys: [{ ...PASSKEY, created_at: "昨日" }] }),
      LIST_UNAVAILABLE,
    ],
    [
      "最後に使った日時が日時として読めない",
      answer({ passkeys: [{ ...PASSKEY, last_used_at: "昨日" }] }),
      LIST_UNAVAILABLE,
    ],
    ["時間切れになる", stalled, `${LIST_UNAVAILABLE}${TIMED_OUT_NOTE}`],
  ])("パスキーの一覧が%s時は、パスキーの行だけに取得できなかった旨を出す", function* ([
    ,
    reply,
    text,
  ]) {
    const api = routes();
    api.on(LIST, reply);
    const { ui, emitted } = yield* openSecurity(api);
    yield* responseLimitPasses;
    yield* ui.expect(ALERT).toHaveText(text);
    yield* ui.sees(MFA_TITLE, ENABLE);
    yield* ui.misses(REGISTER_PASSKEY, DELETE_PASSKEY);
    expect(emitted).toEqual([]);
  });
});

const CHANGES = [
  ["MFA の有効化", "disabled", enableMfa, "多要素認証 (MFA) を有効にしました", true],
  ["MFA の無効化", 8, disableMfa, "多要素認証 (MFA) を無効にしました", true],
  ["パスキーの登録", "disabled", registerPasskey, "パスキーを登録しました", false],
  ["パスキーの削除", "disabled", deletePasskey, "パスキーを削除しました", false],
] as const;

describe("MFA やパスキーを変えた後の読み直し", () => {
  it.each(CHANGES)("%sの後は状態と一覧を読み直し、届いてから済んだ旨を知らせる", function* ([
    ,
    mfa,
    change,
    done,
    focusesMfaTitle,
  ]) {
    const screen = yield* openSecurity(routes(mfa));
    const { ui, api, emitted } = screen;
    const reload = api.hold(STATUS);
    yield* change(screen);
    expect([api.countOf(STATUS), api.countOf(LIST)]).toEqual([2, 2]);
    yield* ui.expect(MFA_TITLE).toBeFocused(focusesMfaTitle);
    expect(emitted).toEqual([]);
    yield* reload.answer(Response.json(statusOf(2)));
    yield* ui.sees(remainingText(2));
    expect(emitted).toEqual([succeeded(`${done}。`)]);
  });

  it.each(CHANGES)("%sの後の読み直しに失敗すると、前の表示を残して伝える", function* ([
    ,
    mfa,
    change,
    done,
  ]) {
    const screen = yield* openSecurity(routes(mfa));
    screen.api.on(STATUS, UNEXPECTED_FAILURE);
    yield* change(screen);
    yield* screen.ui.sees(MFA_TITLE, mfa === "disabled" ? ENABLE : DISABLE);
    yield* screen.ui.misses(ALERT);
    expect(screen.emitted).toEqual([
      failed(`${done}が、表示の更新に失敗しました。ページを再読み込みしてください。`),
    ]);
  });

  it.each([
    [
      "時間切れになる",
      stalled,
      failed(
        "多要素認証 (MFA) を無効にしましたが、表示の更新が時間切れになりました。ページを再読み込みしてください。",
      ),
    ],
    ["session 切れになる", refused("Unauthorized"), SIGN_IN_REQUIRED],
  ])("読み直しが%s時は、その結果を知らせる", function* ([, reply, event]) {
    const screen = yield* openSecurity(routes(8));
    screen.api.on(STATUS, reply);
    yield* disableMfa(screen);
    yield* responseLimitPasses;
    expect(screen.emitted).toEqual([event]);
  });

  it("読み直しの途中に次の操作が済むと、後の読み直しの結果を使い、両方の完了を済んだ順に知らせる", function* () {
    const screen = yield* openSecurity(routes(9));
    const { ui, api, emitted } = screen;
    const first = api.hold(STATUS);
    yield* deletePasskey(screen);
    const second = api.hold(STATUS);
    yield* disableMfa(screen);
    yield* second.answer(Response.json(statusOf("disabled")));
    yield* first.answer(Response.json(statusOf(3)));
    yield* ui.sees(ENABLE);
    yield* ui.misses(DISABLE);
    const announced = [
      succeeded("パスキーを削除しました。"),
      succeeded("多要素認証 (MFA) を無効にしました。"),
    ];
    expect(emitted).toEqual(announced);
    api.on(STATUS, answer(statusOf("disabled")));
    yield* ui.finishClosingDialog;
    yield* registerPasskey(screen);
    expect(emitted).toEqual([...announced, succeeded("パスキーを登録しました。")]);
  });

  it("続けて済んだ操作の読み直しが失敗すると、それぞれの操作について表示が古い旨を知らせる", function* () {
    const screen = yield* openSecurity(routes(9));
    screen.api.hold(STATUS);
    yield* deletePasskey(screen);
    screen.api.on(STATUS, UNEXPECTED_FAILURE);
    yield* disableMfa(screen);
    expect(screen.emitted).toEqual(
      ["パスキーを削除しました", "多要素認証 (MFA) を無効にしました"].map((done) =>
        failed(`${done}が、表示の更新に失敗しました。ページを再読み込みしてください。`),
      ),
    );
  });
});

describe("部品から届く依頼と通知", () => {
  it.each([
    [
      "MFA の登録が再認証を求める",
      {
        mfa: "disabled",
        request: ENROLL,
        tag: "ReauthenticationRequired",
        operate: ({ ui }: Screen) => ui.click(ENABLE),
        event: PageEvents.RequiredReauthentication(),
      },
    ],
    [
      "パスキーの登録が再認証を求める",
      {
        mfa: "disabled",
        request: REGISTRATION_OPTIONS,
        tag: "ReauthenticationRequired",
        operate: registerPasskey,
        event: PageEvents.RequiredReauthentication(),
      },
    ],
    [
      "パスキーの削除が session 切れになる",
      {
        mfa: "disabled",
        request: DELETE,
        tag: "Unauthorized",
        operate: deletePasskey,
        event: SIGN_IN_REQUIRED,
      },
    ],
    [
      "パスキーの削除が見つからずに終わる",
      {
        mfa: "disabled",
        request: DELETE,
        tag: "NotFound",
        operate: deletePasskey,
        event: failed("このパスキーは見つかりませんでした。ページを再読み込みしてください。"),
      },
    ],
  ] as const)("%sと、読み直さずに application へ伝える", function* ([
    ,
    { mfa, request, tag, operate, event },
  ]) {
    const screen = yield* openSecurity(routes(mfa));
    screen.api.on(request, refused(tag));
    yield* operate(screen);
    expect(screen.emitted).toEqual([event]);
    expect(screen.api.countOf(STATUS)).toBe(1);
  });

  it.each([
    [
      "有効化",
      {
        before: "disabled",
        after: 8,
        start: startEnabling,
        request: ACTIVATE,
        submit: "有効にする",
      },
    ],
    [
      "無効化",
      {
        before: 8,
        after: "disabled",
        start: startDisabling,
        request: DISABLE_MFA,
        submit: "無効にする",
      },
    ],
  ] as const)("MFA の%sの dialog は、別の読み直しで状態が入れ替わっても消えず、session 切れを伝えられる", function* ([
    ,
    { before, after, start, request, submit },
  ]) {
    const screen = yield* openSecurity(routes(before));
    const { ui, api, emitted } = screen;
    const reload = api.hold(STATUS);
    yield* deletePasskey(screen);
    yield* start(screen);
    yield* reload.answer(Response.json(statusOf(after)));
    api.on(request, refused("Unauthorized"));
    yield* ui.click(inDialog(submit));
    expect(emitted).toEqual([succeeded("パスキーを削除しました。"), SIGN_IN_REQUIRED]);
  });

  it("別の読み直しが「有効」で届いても、リカバリーコードの表示は消えない", function* () {
    const screen = yield* openSecurity();
    const reload = screen.api.hold(STATUS);
    yield* deletePasskey(screen);
    yield* startEnabling(screen);
    yield* screen.ui.click(inDialog("有効にする"));
    yield* reload.answer(Response.json(statusOf(10)));
    yield* screen.ui.sees(remainingText(10), RECOVERY_CODE);
  });
});
