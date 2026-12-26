import { describe, expect } from "bun:test";
import { Effect, Exit, Fiber, Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  CREATED_CREDENTIAL,
  passkeyBrowser,
  REGISTRATION_OPTIONS,
} from "../../shared/__tests__/passkey-browser";
import {
  ALERT,
  answer,
  button,
  it,
  passes,
  refused,
  screenOf,
  SPINNER,
  TIMED_OUT,
  UNEXPECTED_FAILURE,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import { securityServices } from "../../shared/__tests__/security-services";
import { passkeyOnWire } from "../../shared/__tests__/wire-rows";
import { SpaHttpClient } from "../../shared/spa-http-client";
import {
  loadPasskeyList,
  PasskeyList,
  PasskeySettings,
  PasskeySettingsEvents,
} from "../passkey-settings";

const LIST = "GET /api/account/passkeys";
const EXPIRED_TEXT =
  "パスキーを登録できませんでした。時間が経ちすぎた可能性があります。もう一度登録してください。";
const OPTIONS = "POST /api/account/passkeys/registration-options";
const REGISTER = "POST /api/account/passkeys";
const DELETE_SECOND = "POST /api/account/passkeys/passkey-2/delete";

const TWO = [passkeyOnWire(1, "Google パスワードマネージャー"), passkeyOnWire(2)];

const listing = (count: number) => Array.from({ length: count }, (_, id) => passkeyOnWire(id + 1));

const exact = (text: string) => Locator.text(text, { exact: true });
const spinnerIn = (name: string) => Locator.inside(button(name), SPINNER);
const REGISTER_BUTTON = button("登録する");
const UNNAMED = "パスキー、登録日 2026/03/04、最後に使った日 未使用";
const GOOGLE = "Google パスワードマネージャー、登録日 2026/03/04、最後に使った日 未使用";
const DELETE_UNNAMED = button(`${UNNAMED} のパスキーを削除`);
const DELETE_GOOGLE = button(`${GOOGLE} のパスキーを削除`);
const CANCEL = button("キャンセル");
const CONFIRM = button("削除する");
const DIALOG = HtmlLocator.role("dialog", { name: "パスキーの削除" });
const TITLE = HtmlLocator.role("heading", { name: "パスキー" });
const CONFIRMATION = `${UNNAMED} のパスキーを削除します。削除すると、このパスキーではログインできなくなります。`;
const LIMIT_NOTICE =
  "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。";

const RATE_LIMITED = "操作の回数が上限に達しました。しばらく待ってからもう一度お試しください。";
const UNEXPECTED_TEXT = "処理に失敗しました。しばらく待ってからもう一度お試しください。";
const NOT_FOUND = "このパスキーは見つかりませんでした。ページを再読み込みしてください。";

const notified = (text: string) => PasskeySettingsEvents.Notified({ tone: "Error", text });

type Opening = Readonly<{
  passkeys?: ReadonlyArray<ReturnType<typeof passkeyOnWire>>;
  browser?: boolean;
  create?: () => Promise<unknown>;
  signalUnknown?: ((unknown: unknown) => Promise<void>) | undefined;
}>;

const dismissed = (name: string) => () => Promise.reject(new DOMException("rejected", name));

const routes = () =>
  wire({
    [OPTIONS]: answer(REGISTRATION_OPTIONS),
    [REGISTER]: answer({ ok: true }),
    [DELETE_SECOND]: answer({ ok: true }),
  });

const loaded = (
  api: Wire,
  { passkeys = TWO, browser = true, create, signalUnknown }: Opening = {},
) =>
  Effect.gen(function* () {
    if (browser) {
      yield* passkeyBrowser({ create, signalUnknown });
    }
    api.on(LIST, answer({ passkeys }));
    return yield* SpaHttpClient.use((client) => loadPasskeyList(client.passkey)).pipe(
      Effect.provide(api.layer),
    );
  });

const openPasskeys = (opening: Opening = {}) =>
  Effect.gen(function* () {
    const api = routes();
    const list = yield* loaded(api, opening);
    return yield* screenOf(
      HtmlPlay.make(PasskeySettings.pipe(Component.provide(securityServices(api))), { list }),
      api,
    );
  });

const confirmingDeletion = Effect.fnUntraced(function* (opening: Opening = {}) {
  const screen = yield* openPasskeys(opening);
  yield* screen.ui.click(DELETE_UNNAMED);
  return screen;
});

const inTimeZone = (zone: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = process.env.TZ;
      process.env.TZ = zone;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        process.env.TZ = before ?? "UTC";
      }),
  );

describe("パスキーの行", () => {
  it("見出しと説明の下に、提供元と登録日と最後に使った日を項目ごとに出し、その 3 つを「削除」の名前にする", function* () {
    const used = passkeyOnWire(1, "Google パスワードマネージャー", "2026-05-06T03:00:00.000Z");
    const { ui } = yield* openPasskeys({ passkeys: [used, passkeyOnWire(2)] });
    yield* ui.expect(TITLE).toHaveAttribute("id", "passkey-title");
    yield* ui.sees(
      exact("指紋・顔認証・PIN でログインできます"),
      exact("Google パスワードマネージャー"),
      exact("最後に使った日 2026/05/06"),
      exact("最後に使った日 未使用"),
      button(
        "Google パスワードマネージャー、登録日 2026/03/04、最後に使った日 2026/05/06 のパスキーを削除",
      ),
      DELETE_UNNAMED,
      REGISTER_BUTTON,
    );
    yield* ui.expect(exact("登録日 2026/03/04")).toHaveCount(2);
    yield* ui.misses(Locator.tag("img"), Locator.tag("svg"), DIALOG, exact(LIMIT_NOTICE));
  });

  it("登録日と最後に使った日は、browser の時間帯の日付で出す", function* () {
    yield* inTimeZone("Asia/Tokyo");
    const crossing = {
      ...passkeyOnWire(1, null, "2026-07-08T20:00:00.000Z"),
      created_at: "2026-03-04T20:00:00.000Z",
    };
    const { ui } = yield* openPasskeys({ passkeys: [crossing] });
    yield* ui.sees(exact("登録日 2026/03/05"), exact("最後に使った日 2026/07/09"));
  });

  it("0 本の時は、無いことと「登録する」を出す", function* () {
    const { ui } = yield* openPasskeys({ passkeys: [] });
    yield* ui.sees(exact("登録したパスキーはありません"), REGISTER_BUTTON);
  });

  it("9 本の時は「登録する」を押せ、上限の文言を出さない", function* () {
    const { ui } = yield* openPasskeys({ passkeys: listing(9) });
    yield* ui.enabled(REGISTER_BUTTON);
    yield* ui.misses(exact(LIMIT_NOTICE));
  });

  it("10 本ある時は「登録する」を押せず、理由と削除を促す文言を「登録する」の説明にする", function* () {
    const { ui } = yield* openPasskeys({ passkeys: listing(10) });
    yield* ui.blocked(REGISTER_BUTTON);
    yield* ui.expect(REGISTER_BUTTON).toHaveAttribute("aria-describedby", "passkey-limit-notice");
    yield* ui.expect(Locator.attr("id", "passkey-limit-notice")).toHaveText(LIMIT_NOTICE);
  });

  it.each([
    [0],
    [10],
  ])("WebAuthn の無い browser では、%s 本でも登録の操作も上限の文言も出さない", function* ([
    count,
  ]) {
    const { ui } = yield* openPasskeys({ passkeys: listing(count), browser: false });
    yield* ui.sees(TITLE);
    yield* ui.misses(REGISTER_BUTTON, exact(LIMIT_NOTICE));
  });
});

describe("パスキーの登録", () => {
  it("確認コードを求めずに、browser で作ったパスキーを保存して読み直しを頼む。それまで「登録する」に印を出し、削除を止める", function* () {
    const { ui, api, emitted } = yield* openPasskeys();
    const save = api.hold(REGISTER);
    yield* ui.clickTwiceAtOnce(REGISTER_BUTTON);
    yield* ui.sees(spinnerIn("登録する"));
    yield* ui.blocked(REGISTER_BUTTON, DELETE_GOOGLE, DELETE_UNNAMED);
    yield* ui.misses(DIALOG, HtmlLocator.label("確認コード"));
    expect(api.countOf(OPTIONS)).toBe(1);
    expect(api.bodyOf(REGISTER)).toEqual(CREATED_CREDENTIAL);
    yield* save.answer(Response.json({ ok: true }));
    yield* ui.enabled(REGISTER_BUTTON, DELETE_UNNAMED);
    yield* ui.misses(spinnerIn("登録する"));
    expect(emitted).toEqual([PasskeySettingsEvents.Registered()]);
  });

  it.each([
    ["確認を拒んで閉じる", "NotAllowedError", []],
    [
      "この端末に登録済みである",
      "InvalidStateError",
      [notified("このパスキーはすでに登録されています。")],
    ],
    ["パスキーを作れない", "SecurityError", [notified(UNEXPECTED_TEXT)]],
  ])("browser が%s時は、保存を送らずに押せる状態へ戻る", function* ([, name, events]) {
    const { ui, api, emitted } = yield* openPasskeys({ create: dismissed(name) });
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.enabled(REGISTER_BUTTON);
    expect(api.countOf(REGISTER)).toBe(0);
    expect(emitted).toEqual(events);
  });

  it("browser の確認が時間切れで閉じると、保存を送らずに、やり直しを促す", function* () {
    const { ui, api, emitted } = yield* openPasskeys({ create: dismissed("NotAllowedError") });
    api.on(OPTIONS, answer({ ...REGISTRATION_OPTIONS, timeout: 0 }));
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.enabled(REGISTER_BUTTON);
    expect(api.countOf(REGISTER)).toBe(0);
    expect(emitted).toEqual([notified(EXPIRED_TEXT)]);
  });

  const signalling = () => {
    const signalled: unknown[] = [];
    const signalUnknown = async (unknown: unknown) => {
      signalled.push(unknown);
    };
    return { signalled, signalUnknown };
  };
  const UNKNOWN = { rpId: "auth.example.test", credentialId: CREATED_CREDENTIAL.id };

  it.each([
    ["検証で拒んだ", refused("PasskeyRejected"), [UNKNOWN]],
    ["上限で拒んだ", refused("PasskeyLimitReached"), [UNKNOWN]],
    ["回数の上限で断った", refused("RateLimited"), []],
    ["再認証を求めて断った", refused("ReauthenticationRequired"), []],
    ["すでに登録があると答えた", refused("PasskeyAlreadyRegistered"), []],
    ["保存したか分からない失敗を返した", UNEXPECTED_FAILURE, []],
    ["保存した", answer({ ok: true }), []],
  ] as const)("server が登録を%s時に、使えないと分かるパスキーだけを password manager に知らせる", function* ([
    ,
    reply,
    expected,
  ]) {
    const { signalled, signalUnknown } = signalling();
    const { ui, api } = yield* openPasskeys({ signalUnknown });
    api.on(REGISTER, reply);
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.enabled(REGISTER_BUTTON);
    expect(signalled).toEqual([...expected]);
  });

  it("dialog を取り消した時は、password manager に知らせない", function* () {
    const { signalled, signalUnknown } = signalling();
    const { ui } = yield* openPasskeys({ create: dismissed("NotAllowedError"), signalUnknown });
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.enabled(REGISTER_BUTTON);
    expect(signalled).toEqual([]);
  });

  it.each([
    ["知らせる API が無い", undefined],
    ["知らせることに失敗する", () => Promise.reject(new Error("signal"))],
    ["知らせても返事が来ない", () => new Promise<void>(() => {})],
  ])("%s browser でも、登録の失敗の文言は変わらない", function* ([, signalUnknown]) {
    const { ui, api, emitted } = yield* openPasskeys({ signalUnknown });
    api.on(REGISTER, refused("PasskeyRejected"));
    yield* ui.click(REGISTER_BUTTON);
    expect(emitted).toEqual([notified(EXPIRED_TEXT)]);
  });

  it("再認証が要る時は、文言を出さずにログインし直しを頼む", function* () {
    const { ui, api, emitted } = yield* openPasskeys();
    api.on(OPTIONS, refused("ReauthenticationRequired"));
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.enabled(REGISTER_BUTTON);
    expect(emitted).toEqual([PasskeySettingsEvents.RequiredReauthentication()]);
  });

  it("登録の途中で画面を離れても、browser で作ったパスキーを server に保存する", function* () {
    const api = routes();
    const credential = Promise.withResolvers<unknown>();
    const list = yield* loaded(api, { create: () => credential.promise });
    const options = api.hold(OPTIONS);
    const page = yield* Scope.make();
    const play = yield* HtmlPlay.make(
      PasskeySettings.pipe(Component.provide(securityServices(api))),
      {
        list,
      },
    ).pipe(Scope.provide(page));
    yield* play.click(REGISTER_BUTTON);
    yield* passes(0);
    const leaving = yield* Effect.forkChild(Scope.close(page, Exit.void));
    yield* passes(0);
    yield* options.answer(Response.json(REGISTRATION_OPTIONS));
    credential.resolve(CREATED_CREDENTIAL);
    yield* passes(0);
    expect(api.countOf(REGISTER)).toBe(1);
    yield* Fiber.join(leaving);
  });
});

describeOperation("パスキーの登録", {
  open: () => openPasskeys(),
  start: { button: REGISTER_BUTTON },
  request: REGISTER,
  failures: [
    [
      "PasskeyRejected",
      "パスキーを登録できませんでした。時間が経ちすぎた可能性があります。もう一度登録してください。",
    ],
    ["PasskeyAlreadyRegistered", "このパスキーはすでに登録されています。"],
    [
      "PasskeyLimitReached",
      "登録できるパスキーの数の上限に達しています。ページを再読み込みして、不要なパスキーを削除してください。",
    ],
    ["RateLimited", RATE_LIMITED],
    ["Unexpected", UNEXPECTED_TEXT],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([notified(text)]);
      yield* ui.enabled(REGISTER_BUTTON, DELETE_UNNAMED);
    }),
});

describe("パスキーの削除", () => {
  it.each([
    ["キャンセル"],
    ["閉じる"],
  ])("対象を示す確認の dialog を出し、「%s」で閉じると削除を送らず、開き直せる", function* ([
    label,
  ]) {
    const { ui, api } = yield* confirmingDeletion();
    yield* ui.sees(DIALOG, exact(CONFIRMATION), CONFIRM);
    yield* ui.enabled(CANCEL, CONFIRM);
    yield* ui.misses(spinnerIn("削除する"));
    yield* ui.click(button(label));
    yield* ui.misses(DIALOG);
    yield* ui.finishClosingDialog;
    yield* ui.click(DELETE_UNNAMED);
    yield* ui.sees(DIALOG);
    expect(api.countOf(DELETE_SECOND)).toBe(0);
  });

  it("確定すると選んだ項目の削除を 1 回だけ送り、応答まで操作を止める。済むと読み直しを頼んで閉じ、focus を見出しへ移す", function* () {
    const { ui, api, emitted } = yield* confirmingDeletion();
    const removal = api.hold(DELETE_SECOND);
    yield* ui.clickTwiceAtOnce(CONFIRM);
    yield* ui.sees(spinnerIn("削除する"));
    yield* ui.misses(spinnerIn("登録する"));
    yield* ui.blocked(CANCEL, CONFIRM, REGISTER_BUTTON, DELETE_GOOGLE, DELETE_UNNAMED);
    yield* ui.expect(button("閉じる")).toBeDisabled();
    expect(api.countOf(DELETE_SECOND)).toBe(1);
    yield* removal.answer(Response.json({ ok: true }));
    yield* ui.misses(DIALOG);
    expect(emitted).toEqual([PasskeySettingsEvents.Deleted()]);
    yield* ui.expect(TITLE).toBeFocused(false);
    yield* ui.finishClosingDialog;
    yield* ui.expect(TITLE).toBeFocused();
  });

  it("dialog の後ろで登録が始まると、終わるまで削除を確定もキャンセルもできない", function* () {
    const { ui, api } = yield* confirmingDeletion();
    api.hold(OPTIONS);
    yield* ui.click(REGISTER_BUTTON);
    yield* ui.blocked(CANCEL);
    yield* ui.click(CONFIRM);
    expect(api.countOf(DELETE_SECOND)).toBe(0);
  });

  it("削除の session が切れていたら、dialog を開いたままログインを頼む", function* () {
    const { ui, api, emitted } = yield* confirmingDeletion();
    api.on(DELETE_SECOND, refused("Unauthorized"));
    yield* ui.click(CONFIRM);
    yield* ui.sees(DIALOG);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
  });

  it("確認の dialog を出している間に一覧を読めなくなっても、dialog は残って閉じられる", function* () {
    const { ui, setProps } = yield* confirmingDeletion();
    yield* setProps({ list: PasskeyList.Failed({ failure: "Unexpected" }) });
    yield* ui.sees(ALERT, DIALOG);
    yield* ui.click(CANCEL);
    yield* ui.misses(DIALOG);
  });
});

describeOperation("パスキーの削除", {
  open: () => confirmingDeletion(),
  start: { button: CONFIRM },
  request: DELETE_SECOND,
  failures: [
    ["NotFound", NOT_FOUND],
    ["RateLimited", RATE_LIMITED],
    ["Unexpected", UNEXPECTED_TEXT],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([notified(text)]);
      yield* ui.misses(DIALOG);
      yield* ui.finishClosingDialog;
      yield* ui.expect(TITLE).toBeFocused(false);
      yield* ui.click(DELETE_UNNAMED);
      yield* ui.sees(DIALOG);
    }),
});
