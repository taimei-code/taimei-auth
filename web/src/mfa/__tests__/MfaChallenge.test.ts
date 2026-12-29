import { describe, expect } from "bun:test";
import { Effect, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  answer,
  button,
  it,
  networkDown,
  refused,
  type Reply,
  responseLimitPasses,
  screenOf,
  TIMED_OUT,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import { RouteHref } from "../../shared/route-href";
import { MfaChallengePage, MfaChallengePageEvents } from "../pages/MfaChallenge";

const STATE = "GET /api/mfa/challenge";
const VERIFY = "POST /api/mfa/challenge/verify";

const SIGN_IN_HREF = RouteHref.make("/auth?service_name=accounts&redirect_url=x");
const PASSED = MfaChallengePageEvents.PassedChallenge({ redirectUrl: "https://app.example.com/" });

const CONTINUE = button("ログインを続ける");
const USE_RECOVERY = button("リカバリーコードを使う");
const USE_TOTP = button("認証アプリの確認コードを使う");
const CODE_INPUT = HtmlLocator.label("確認コード");
const RECOVERY_INPUT = HtmlLocator.label("リカバリーコード");
const FORM = Locator.tag("form");
const CODE_ERROR = Locator.attr("id", "mfa-challenge-code-error");
const LOADING = HtmlLocator.role("status");
const EXPIRED = Locator.text(
  "セッションの有効期限が切れました。お手数ですが、もう一度ログインしてください。",
);

const GENERIC_FAILURE = "処理に失敗しました。しばらく待ってからもう一度お試しください。";
const REQUIRED = "確認コードを入力してください。";

const challengeApi = () =>
  wire({
    [STATE]: answer({ pending: true }),
    [VERIFY]: answer({ redirect_url: "https://app.example.com/" }),
  });

const openChallenge = Effect.fnUntraced(function* (api: Wire = challengeApi()) {
  return yield* screenOf(
    HtmlPlay.make(MfaChallengePage.pipe(Component.provide(api.layer)), {
      signInHref: SIGN_IN_HREF,
    }),
    api,
  );
});

const submitCode = Effect.fnUntraced(function* (reply: Reply) {
  const opened = yield* openChallenge();
  opened.api.on(VERIFY, reply);
  yield* opened.ui.type(CODE_INPUT, "123456");
  yield* opened.ui.click(CONTINUE);
  return opened;
});

describe("MFA チャレンジの画面を開く", () => {
  it("保留中かを 1 回だけ問い合わせ、答えが届くまで読み込み中だけを出す", function* () {
    const api = challengeApi();
    const state = api.hold(STATE);
    const { ui } = yield* openChallenge(api);
    yield* ui.expect(LOADING).toHaveText("読み込み中…");
    yield* ui.misses(CODE_INPUT, CONTINUE);
    yield* state.answer(Response.json({ pending: true }));
    yield* ui.sees(
      HtmlLocator.role("heading", { name: "多要素認証 (MFA)" }),
      Locator.text("ログインを完了するには、追加の確認が必要です"),
      CODE_INPUT,
    );
    expect(api.countOf(STATE)).toBe(1);
  });

  it("保留中でないと、期限切れの案内とログイン画面への link を出す", function* () {
    const api = challengeApi();
    api.on(STATE, answer({ pending: false }));
    const { ui } = yield* openChallenge(api);
    yield* ui.sees(EXPIRED, Locator.text("ログインをやり直してください"));
    yield* ui
      .expect(HtmlLocator.role("link", { name: "ログイン画面へ" }))
      .toHaveAttributes({ href: SIGN_IN_HREF });
    yield* ui.misses(CODE_INPUT, CONTINUE);
  });

  it.each([
    ["通信できない", networkDown],
    ["回数の上限", refused("RateLimited")],
  ])("問い合わせが失敗 (%s) しても、入力を許す", function* ([, reply]) {
    const api = challengeApi();
    api.on(STATE, reply);
    const { ui } = yield* openChallenge(api);
    yield* ui.sees(CODE_INPUT);
    expect(api.countOf(STATE)).toBe(1);
  });

  it("確認コードの欄は OTP の自動入力の属性と hint を持ち、やり直しの link を出す", function* () {
    const { ui } = yield* openChallenge();
    yield* ui.expect(CODE_INPUT).toHaveAttributes({
      autocomplete: "one-time-code",
      inputmode: "numeric",
      "aria-invalid": "false",
      "aria-describedby": "mfa-challenge-code-hint",
    });
    yield* ui.enabled(CONTINUE, USE_RECOVERY);
    yield* ui
      .expect(HtmlLocator.role("link", { name: "ログインをやり直す" }))
      .toHaveAttributes({ href: SIGN_IN_HREF });
  });
});

describe("MFA チャレンジのコードの送信", () => {
  it.each([
    ["確認コード", " １２ ３４５６ ", CODE_INPUT, [], { code: "123456", kind: "totp" }],
    [
      "リカバリーコード",
      " abcde－12345 ",
      RECOVERY_INPUT,
      [USE_RECOVERY],
      { code: "abcde-12345", kind: "recovery_code" },
    ],
  ] as const)(
    "%sは整えて送り、成功すると戻り先を親に知らせる",
    function* ([, typed, field, toggles, sent]) {
      const { ui, api, emitted } = yield* openChallenge();
      for (const toggle of toggles) {
        yield* ui.click(toggle);
      }
      yield* ui.type(field, typed);
      yield* ui.click(CONTINUE);
      expect(api.bodyOf(VERIFY)).toEqual(sent);
      yield* ui.expect(LOADING).toHaveText("ログインを完了しています…");
      expect(emitted).toEqual([PASSED]);
    },
  );

  it("空白だけのコードは送らず、入力を促して欄へ focus し、入力すると文言を消す", function* () {
    const { ui, api } = yield* openChallenge();
    yield* ui.type(CODE_INPUT, "  ");
    yield* ui.click(CONTINUE);
    yield* ui.sees(Locator.text(REQUIRED));
    yield* ui.expect(CODE_INPUT).toBeFocused();
    expect(api.countOf(VERIFY)).toBe(0);
    yield* ui.type(CODE_INPUT, "1");
    yield* ui.misses(Locator.text(REQUIRED));
  });

  it("切り替えると、欄を空にして誤りを消し、文字のキーボードにする", function* () {
    const { ui } = yield* openChallenge();
    yield* ui.type(CODE_INPUT, "123");
    yield* ui.click(USE_RECOVERY);
    yield* ui.expect(RECOVERY_INPUT).toHaveAttributes({ inputmode: "text" });
    yield* ui.expect(RECOVERY_INPUT).toHaveValue("");
    yield* ui.misses(CODE_INPUT);
    yield* ui.click(CONTINUE);
    yield* ui.sees(Locator.text("リカバリーコードを入力してください。"));
    yield* ui.click(USE_TOTP);
    yield* ui.expect(CODE_INPUT).toHaveValue("");
    yield* ui.misses(Locator.text("リカバリーコードを入力してください。"), Locator.text(REQUIRED));
  });

  it("送っている間は入力と切り替えを止め、submit を重ねても 1 回だけ送る", function* () {
    const { ui, api } = yield* openChallenge();
    api.hold(VERIFY);
    yield* ui.type(CODE_INPUT, "123456");
    yield* ui.submit(FORM);
    yield* ui.submit(FORM);
    expect(api.countOf(VERIFY)).toBe(1);
    yield* ui.expect(CODE_INPUT).toBeDisabled();
    yield* ui.blocked(CONTINUE, USE_RECOVERY);
  });

  it.each([
    ["誤ったコード", refused("InvalidCode"), "入力されたコードが正しくありません。"],
    [
      "試行の上限",
      refused("Locked"),
      "試行回数が上限に達したか、確認を一時的に受け付けられません。時間をおいてやり直してください。上限に達した時は、最長で 24 時間かかります。",
    ],
    [
      "回数の上限",
      refused("RateLimited"),
      "操作の回数が上限に達しました。しばらく待ってからもう一度お試しください。",
    ],
    ["本文の無い 400", () => new Response(null, { status: 400 }), GENERIC_FAILURE],
    ["戻り先が空の成功", answer({ redirect_url: "" }), GENERIC_FAILURE],
  ])("%sでは、理由を欄の説明に結んで欄へ focus し、続けて入力できる", function* ([, reply, text]) {
    const { ui, emitted } = yield* submitCode(reply);
    yield* ui.expect(CODE_ERROR).toHaveText(text);
    yield* ui.expect(CODE_INPUT).toHaveAttributes({
      "aria-invalid": "true",
      "aria-describedby": "mfa-challenge-code-hint mfa-challenge-code-error",
    });
    yield* ui.expect(CODE_INPUT).toBeFocused();
    yield* ui.enabled(CONTINUE);
    expect(emitted).toEqual([]);
  });

  it("応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
    const api = challengeApi();
    api.hold(VERIFY);
    const { ui } = yield* openChallenge(api);
    yield* ui.type(CODE_INPUT, "123456");
    yield* ui.click(CONTINUE);
    yield* responseLimitPasses;
    yield* ui.expect(CODE_ERROR).toHaveText(TIMED_OUT);
  });

  it("期限が切れていたら、期限切れの案内に替える", function* () {
    const { ui, emitted } = yield* submitCode(refused("ChallengeExpired"));
    yield* ui.sees(EXPIRED);
    yield* ui.misses(CODE_INPUT);
    expect(emitted).toEqual([]);
  });
});

const Host = Html.component({
  name: "MfaChallengeHost",
  props: Schema.Struct({ opening: Schema.String }),
  model: Schema.Null,
  message: MfaChallengePageEvents,
  events: MfaChallengePageEvents,
}).make({
  init: () => null,
  update: { PassedChallenge: ($, event) => $.emit(event) },
  view: (h) =>
    MfaChallengePage(h, {
      key: h.props.opening,
      props: { signInHref: SIGN_IN_HREF },
      onEmit: { PassedChallenge: (event) => event },
    }),
});

const openHost = (api: Wire) =>
  screenOf(HtmlPlay.make(Host.pipe(Component.provide(api.layer)), { opening: "first" }), api);

describe("作り直す前の MFA チャレンジの画面への応答", () => {
  it("読み込みの応答は、今の画面を変えない", function* () {
    const api = challengeApi();
    const state = api.hold(STATE);
    const { ui, setProps } = yield* openHost(api);
    yield* setProps({ opening: "second" });
    yield* state.answer(Response.json({ pending: false }));
    yield* ui.sees(LOADING);
    yield* ui.misses(EXPIRED);
    yield* state.answer(Response.json({ pending: true }));
    yield* ui.sees(CODE_INPUT);
  });

  it("送信の成功は、戻り先を知らせない", function* () {
    const api = challengeApi();
    const verify = api.hold(VERIFY);
    const { ui, setProps, emitted } = yield* openHost(api);
    yield* ui.type(CODE_INPUT, "123456");
    yield* ui.click(CONTINUE);
    yield* setProps({ opening: "second" });
    yield* verify.answer(Response.json({ redirect_url: "https://app.example.com/" }));
    yield* ui.sees(CODE_INPUT);
    expect(emitted).toEqual([]);
  });
});
