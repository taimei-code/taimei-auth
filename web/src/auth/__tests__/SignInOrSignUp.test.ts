import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlHead } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import type { SignInPurpose } from "@core/sign-in-params";

import { passkeyBrowser } from "../../shared/__tests__/passkey-browser";
import {
  ALERT,
  answer,
  button,
  it,
  networkDown,
  refused,
  type Reply,
  responseLimitPasses,
  type Screen,
  screenOf,
  SPINNER,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { RouteHref } from "../../shared/route-href";
import {
  OtherPageLink,
  SignInOrSignUpPage,
  SignInOrSignUpPageEvents,
  type SignKind,
} from "../pages/SignInOrSignUp";

const MAGIC_LINK = "POST /api/auth/sign-in/magic-link";
const GITHUB = "POST /api/auth/sign-in/social";
const OPTIONS = "POST /api/passkey/sign-in/options";
const VERIFY = "POST /api/passkey/sign-in/verify";

const ORIGIN = "https://auth.taimei-code.com";
const REDIRECT_URL = "https://app.taimei-code.com/";
const WELCOME_URL = "https://app.taimei-code.com/welcome";
const NEXT_URL = "https://app.taimei-code.com/next";
const EMAIL = "user@example.com";
const NAME = "山田 太郎";
const TARGET = { service_name: "taimei", redirect_url: REDIRECT_URL } as const;
const ORDINARY: SignInPurpose = { type: "Ordinary", target: TARGET, sign_up_url: WELCOME_URL };
const INVITED: SignInPurpose = {
  type: "AcceptingInvitation",
  target: TARGET,
  invitation_token: "token-1",
};
const ACCEPT_URL = `${ORIGIN}/auth/signup/accept-invitation?invitation_token=token-1&service_name=taimei&redirect_url=${encodeURIComponent(REDIRECT_URL)}`;
const ASSERTION = {
  id: "Y3JlZA",
  rawId: "Y3JlZA",
  type: "public-key",
  response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln" },
  clientExtensionResults: {},
};

const link = (name: string) => HtmlLocator.role("link", { name });
const NAME_FIELD = HtmlLocator.label("お名前");
const EMAIL_FIELD = HtmlLocator.label("メールアドレス");
const FORM = HtmlLocator.role("form");
const SEND = button("Magic Link を送信");
const GITHUB_SIGN_IN = button("GitHub でログイン");
const PASSKEY = button("パスキーでログイン");
const CANARY_INPUT = Locator.attr("name", "canary_token");

const MAGIC_LINK_FAILED = "Magic Link の送信に失敗しました";
const GITHUB_FAILED = "GitHub ログインに失敗しました";
const PASSKEY_FAILED =
  "パスキーでログインできませんでした。もう一度試すか、Magic Link か GitHub でログインしてください。";

const ROUTES = [
  ["Magic Link", SEND, MAGIC_LINK],
  ["GitHub", GITHUB_SIGN_IN, GITHUB],
  ["パスキー", PASSKEY, OPTIONS],
] as const;
const ALL_BUTTONS = ROUTES.map(([, target]) => target);

const rejectedWith = (status: number, body: object) => () => Response.json(body, { status });

const asserted = () => Promise.resolve(ASSERTION);
const dismissed = () => Promise.reject(new DOMException("dismissed", "NotAllowedError"));

type Opening = Readonly<{
  kind?: SignKind;
  purpose?: SignInPurpose;
  canaryTokenId?: string | undefined;
  otherPageLink?: OtherPageLink;
}>;

const openPage = ({
  kind = "SignIn",
  purpose = ORDINARY,
  canaryTokenId,
  otherPageLink = OtherPageLink.InApp({ href: RouteHref.make("/other") }),
}: Opening = {}) => {
  const api = wire({
    [MAGIC_LINK]: answer({ status: true }),
    [GITHUB]: answer({ redirect: false }),
    [OPTIONS]: answer({ challenge: "Y2hhbGxlbmdl" }),
    [VERIFY]: answer({ redirect_url: NEXT_URL }),
  });
  return screenOf(
    HtmlPlay.make(SignInOrSignUpPage.pipe(Component.provide(api.layer)), {
      kind,
      purpose,
      origin: ORIGIN,
      canaryTokenId,
      otherPageLink,
    }),
    api,
  );
};

const openReady = Effect.fnUntraced(function* (get?: () => Promise<unknown>) {
  yield* passkeyBrowser({ get });
  const opened = yield* openPage();
  yield* opened.ui.type(EMAIL_FIELD, EMAIL);
  return opened;
});

const showsFailure = ({ ui }: Screen, text: string) =>
  Effect.gen(function* () {
    yield* ui.expect(ALERT).toHaveCount(1);
    yield* ui.expect(ALERT).toHaveText(text);
    yield* ui.misses(Locator.attr("aria-disabled", "true"));
    yield* ui.enabled(EMAIL_FIELD);
  });

describe("画面の種類ごとの表示", () => {
  it.each([
    [
      "ログイン",
      "SignIn",
      "taimei にログイン",
      "Magic Link または GitHub アカウントでログイン",
      ["Magic Link を送信", "GitHub でログイン"],
      "新規登録",
    ],
    [
      "新規登録",
      "SignUp",
      "taimei に登録",
      "Magic Link または GitHub で新規登録",
      ["Magic Link で登録", "GitHub で登録"],
      "ログイン",
    ],
    [
      "再認証",
      "Reauthenticate",
      "taimei にもう一度ログイン",
      "本人確認のため、もう一度ログインしてください",
      ["Magic Link を送信", "GitHub でログイン"],
      "元の画面へ戻る",
    ],
  ] as const)(
    "%sの画面は、見出し、説明、ログインの手段、もう一方への link を出す",
    function* ([, kind, title, description, buttons, otherPage]) {
      const { ui } = yield* openPage({ kind });
      yield* ui.sees(
        HtmlLocator.role("heading", { level: 1, name: title }),
        Locator.text(description),
        Locator.text("URL が auth.taimei-code.com であることを確認してください"),
        Locator.text("* は必須の項目です。"),
        EMAIL_FIELD,
      );
      yield* ui.expect(Locator.text("*", { exact: true })).toHaveCount(kind === "SignUp" ? 2 : 1);
      yield* ui.expect(NAME_FIELD).toHaveCount(kind === "SignUp" ? 1 : 0);
      yield* ui
        .expect(EMAIL_FIELD)
        .toHaveAttributes({ name: "email", autocomplete: "username", "aria-invalid": "false" });
      if (kind === "SignUp") {
        yield* ui
          .expect(NAME_FIELD)
          .toHaveAttributes({ name: "name", autocomplete: "name", "aria-invalid": "false" });
      }
      yield* ui.enabled(...buttons.map(button));
      yield* ui.expect(HtmlLocator.role("link")).toHaveCount(1);
      yield* ui.expect(link(otherPage)).toHaveAttribute("href", "/other");
    },
  );

  it("別の application への link は、document を読み直す link にする", function* () {
    const { ui } = yield* openPage({
      kind: "Reauthenticate",
      otherPageLink: OtherPageLink.External({ href: "/account" }),
    });
    yield* ui
      .expect(link("元の画面へ戻る"))
      .toHaveAttributes({ href: "/account", rel: "external" });
  });

  it.each([
    ["ログイン", "SignIn", "Magic Link を送信"],
    ["新規登録", "SignUp", "Magic Link で登録"],
  ] as const)(
    "招待の token を持つ%sの画面は、GitHub とパスキーを出さず、Magic Link を使うように伝える",
    function* ([, kind, submit]) {
      yield* passkeyBrowser();
      const { ui } = yield* openPage({ kind, purpose: INVITED });
      yield* ui.sees(
        button(submit),
        Locator.text(
          "招待を受諾するには、招待されたメールアドレスで Magic Link をご利用ください。",
        ),
      );
      yield* ui.expect(HtmlLocator.role("button")).toHaveCount(1);
    },
  );

  it.each([
    ["ログインの画面に出す", "SignIn", 1],
    ["再認証の画面に出す", "Reauthenticate", 1],
    ["新規登録の画面に出さない", "SignUp", 0],
  ] as const)(
    "パスキーに対応した browser では、「パスキーでログイン」を%s",
    function* ([, kind, count]) {
      yield* passkeyBrowser();
      const { ui } = yield* openPage({ kind });
      yield* ui.expect(PASSKEY).toHaveCount(count);
    },
  );

  it("パスキーに対応しない browser では、「パスキーでログイン」を出さない", function* () {
    const { ui } = yield* openPage();
    yield* ui.sees(GITHUB_SIGN_IN);
    yield* ui.misses(PASSKEY);
  });

  it("canary の token があると、favicon と見えない link と hidden の input に埋め込む", function* () {
    const { ui, head } = yield* openPage({ canaryTokenId: "token-1" });
    expect(head<HtmlHead.HtmlHead>().links).toEqual([
      HtmlHead.link({
        rel: "icon",
        href: "/auth/canary-token/token-1.ico",
        type: "image/x-icon",
        key: "canary-token-icon",
      }),
    ]);
    yield* ui
      .expect(Locator.attr("href", "/auth/canary-token/token-1"))
      .toHaveAttributes({ "aria-hidden": "true", tabindex: "-1" });
    yield* ui.expect(CANARY_INPUT).toHaveAttributes({ type: "hidden", "aria-hidden": "true" });
    yield* ui.expect(CANARY_INPUT).toHaveValue("token-1");
  });

  it.each([[undefined], [""]])(
    "canary の token が %p なら、何も埋め込まない",
    function* ([canaryTokenId]) {
      const { ui, head } = yield* openPage({ canaryTokenId });
      expect(head<HtmlHead.HtmlHead>().links).toEqual([]);
      yield* ui.misses(CANARY_INPUT);
      yield* ui.expect(HtmlLocator.role("link")).toHaveCount(1);
    },
  );
});

describe("必須の欄", () => {
  it.each([
    ["", "メールアドレスを入力してください。"],
    ["   ", "メールアドレスを入力してください。"],
    ["user", "メールアドレスの形式が正しくありません。"],
  ])(
    "メールアドレス「%s」で送ると、送らずに誤りを出して欄へ focus し、直すと消える",
    function* ([value, error]) {
      const { ui, api } = yield* openPage();
      yield* ui.type(EMAIL_FIELD, value);
      yield* ui.click(SEND);
      yield* ui.sees(Locator.text(error));
      yield* ui.expect(EMAIL_FIELD).toHaveAttribute("aria-invalid", "true");
      yield* ui.expect(EMAIL_FIELD).toBeFocused();
      expect(api.countOf(MAGIC_LINK)).toBe(0);
      yield* ui.type(EMAIL_FIELD, EMAIL);
      yield* ui.misses(Locator.text(error));
    },
  );

  it("新規登録を空のまま送ると、送らずに両方の欄に誤りを出し、最初のお名前の欄へ focus する", function* () {
    const { ui, api } = yield* openPage({ kind: "SignUp" });
    yield* ui.click(button("Magic Link で登録"));
    yield* ui.sees(
      Locator.text("お名前を入力してください。"),
      Locator.text("メールアドレスを入力してください。"),
    );
    yield* ui.expect(NAME_FIELD).toHaveAttribute("aria-invalid", "true");
    yield* ui.expect(NAME_FIELD).toBeFocused();
    expect(api.countOf(MAGIC_LINK)).toBe(0);
  });
});

describe("Magic Link の送信", () => {
  const SIGN_IN_SENT = "メール内のリンクをクリックしてログインを完了してください。";
  const SIGN_UP_SENT = "メール内のリンクをクリックして登録を完了してください。";

  it.each([
    ["ログイン", "SignIn", ORDINARY, "Magic Link を送信", REDIRECT_URL, SIGN_IN_SENT],
    ["再認証", "Reauthenticate", ORDINARY, "Magic Link を送信", REDIRECT_URL, SIGN_IN_SENT],
    ["新規登録", "SignUp", ORDINARY, "Magic Link で登録", WELCOME_URL, SIGN_UP_SENT],
    [
      "sign_up_url の無い新規登録",
      "SignUp",
      { type: "Ordinary", target: TARGET },
      "Magic Link で登録",
      REDIRECT_URL,
      SIGN_UP_SENT,
    ],
    ["招待からのログイン", "SignIn", INVITED, "Magic Link を送信", ACCEPT_URL, SIGN_IN_SENT],
  ] as const)(
    "%sの Magic Link は、その入口の戻り先を callback にして送り、送信済みの文だけを残す",
    function* ([, kind, purpose, submit, callbackURL, sent]) {
      const { ui, api } = yield* openPage({ kind, purpose });
      const name = kind === "SignUp" ? { name: NAME } : {};
      if (kind === "SignUp") {
        yield* ui.type(NAME_FIELD, NAME);
      }
      yield* ui.type(EMAIL_FIELD, EMAIL);
      yield* ui.click(button(submit));
      expect(api.bodyOf(MAGIC_LINK)).toEqual({ email: EMAIL, callbackURL, ...name });
      yield* ui.sees(Locator.text(`${EMAIL} に Magic Link を送信しました。${sent}`));
      yield* ui.misses(FORM, HtmlLocator.role("button"), HtmlLocator.role("link"));
    },
  );
});

describe("GitHub の認証", () => {
  it.each([
    ["ログイン", "SignIn", GITHUB_SIGN_IN, REDIRECT_URL],
    ["再認証", "Reauthenticate", GITHUB_SIGN_IN, REDIRECT_URL],
    ["新規登録", "SignUp", button("GitHub で登録"), WELCOME_URL],
  ] as const)(
    "%sの GitHub の認証は、その入口の戻り先を callback にして始め、移るまで送信中のままにする",
    function* ([, kind, gitHub, callbackURL]) {
      const { ui, api } = yield* openPage({ kind });
      yield* ui.click(gitHub);
      expect(api.bodyOf(GITHUB)).toEqual({ provider: "github", callbackURL });
      yield* ui.blocked(gitHub);
      yield* ui.misses(ALERT);
    },
  );
});

describe("パスキーでのログイン", () => {
  it("redirect_url を渡して認証し、返った遷移先を application に知らせて、移るまで送信中のままにする", function* () {
    const { ui, api, emitted } = yield* openReady(asserted);
    yield* ui.click(PASSKEY);
    expect(api.bodyOf(OPTIONS)).toEqual({ redirect_url: REDIRECT_URL });
    expect(api.bodyOf(VERIFY)).toEqual(ASSERTION);
    expect(emitted).toEqual([
      SignInOrSignUpPageEvents.SignedInWithPasskey({ redirectUrl: NEXT_URL }),
    ]);
    yield* ui.blocked(...ALL_BUTTONS);
  });

  it("browser の確認を取り消すと、誤りを出さずに、また押せる", function* () {
    const { ui, api, emitted } = yield* openReady(dismissed);
    yield* ui.click(PASSKEY);
    yield* ui.misses(ALERT, SPINNER);
    yield* ui.enabled(...ALL_BUTTONS);
    expect(api.countOf(OPTIONS)).toBe(1);
    expect(api.countOf(VERIFY)).toBe(0);
    expect(emitted).toEqual([]);
  });
});

describe("送信中と失敗", () => {
  it.each(ROUTES)(
    "%s の応答を待つ間は、そのボタンだけが送信中の表示になり、どの経路も始められない",
    function* ([, target, request]) {
      const { ui, api } = yield* openReady();
      api.hold(request);
      const start = request === MAGIC_LINK ? ui.click : ui.clickTwiceAtOnce;
      yield* start(target);
      yield* ui.expect(SPINNER).toHaveCount(1);
      yield* ui.sees(Locator.inside(target, SPINNER));
      yield* ui.blocked(...ALL_BUTTONS);
      yield* ui.expect(EMAIL_FIELD).toBeDisabled();
      yield* ui.submit(FORM);
      expect(ROUTES.map(([, , each]) => api.countOf(each))).toEqual(
        ROUTES.map(([, , each]) => (each === request ? 1 : 0)),
      );
    },
  );

  it.each<readonly [string, SignKind, Locator.Locator, string, Reply, string]>([
    [
      "Magic Link の拒否 (server の文言あり)",
      "SignIn",
      SEND,
      MAGIC_LINK,
      rejectedWith(400, { message: "送れません" }),
      "送れません",
    ],
    ["Magic Link の拒否", "SignIn", SEND, MAGIC_LINK, rejectedWith(500, {}), MAGIC_LINK_FAILED],
    ["Magic Link の通信の失敗", "SignIn", SEND, MAGIC_LINK, networkDown, MAGIC_LINK_FAILED],
    [
      "GitHub の拒否 (server の文言あり)",
      "SignIn",
      GITHUB_SIGN_IN,
      GITHUB,
      rejectedWith(400, { message: "始められません" }),
      "始められません",
    ],
    ["GitHub の拒否", "SignIn", GITHUB_SIGN_IN, GITHUB, rejectedWith(500, {}), GITHUB_FAILED],
    ["GitHub の通信の失敗", "SignIn", GITHUB_SIGN_IN, GITHUB, networkDown, GITHUB_FAILED],
    [
      "新規登録の GitHub の失敗",
      "SignUp",
      button("GitHub で登録"),
      GITHUB,
      networkDown,
      "GitHub サインアップに失敗しました",
    ],
    ["パスキーの拒否", "SignIn", PASSKEY, OPTIONS, refused("PasskeyRejected"), PASSKEY_FAILED],
    ["パスキーの試行枠の超過", "SignIn", PASSKEY, OPTIONS, refused("RateLimited"), PASSKEY_FAILED],
  ])(
    "%sは、その文言を alert に 1 つ出し、また送れる",
    function* ([, kind, target, request, reply, text]) {
      yield* passkeyBrowser();
      const opened = yield* openPage({ kind });
      opened.api.on(request, reply);
      if (kind === "SignUp") {
        yield* opened.ui.type(NAME_FIELD, NAME);
      }
      yield* opened.ui.type(EMAIL_FIELD, EMAIL);
      yield* opened.ui.click(target);
      yield* showsFailure(opened, text);
      yield* opened.ui.click(target);
      expect(opened.api.countOf(request)).toBe(2);
    },
  );

  it.each(ROUTES)(
    "%s の応答が返らないと、上限の時間で待つのをやめ、済んだか確かめられなかった旨を出し、また送れる",
    function* ([, target, request]) {
      const opened = yield* openReady();
      opened.api.hold(request);
      yield* opened.ui.click(target);
      yield* responseLimitPasses;
      yield* showsFailure(opened, TIMED_OUT);
      yield* opened.ui.click(target);
      expect(opened.api.countOf(request)).toBe(2);
    },
  );

  it("次の経路を始めると前の失敗の文言は消え、次の失敗の文言だけが出る", function* () {
    const opened = yield* openReady();
    const { ui, api } = opened;
    api.on(MAGIC_LINK, rejectedWith(500, {}));
    const gitHub = api.hold(GITHUB);
    const passkey = api.hold(OPTIONS);
    yield* ui.click(SEND);
    yield* showsFailure(opened, MAGIC_LINK_FAILED);
    yield* ui.click(GITHUB_SIGN_IN);
    yield* ui.misses(ALERT);
    yield* gitHub.answer(Response.json({}, { status: 500 }));
    yield* showsFailure(opened, GITHUB_FAILED);
    yield* ui.click(PASSKEY);
    yield* ui.misses(ALERT);
    yield* passkey.answer(refused("PasskeyRejected"));
    yield* showsFailure(opened, PASSKEY_FAILED);
    api.hold(MAGIC_LINK);
    yield* ui.click(SEND);
    yield* ui.misses(ALERT);
  });

  it("失敗の後の送信が必須の欄で止まっても、前の失敗の文言は残る", function* () {
    const { ui, api } = yield* openReady();
    api.on(GITHUB, networkDown);
    yield* ui.click(GITHUB_SIGN_IN);
    yield* ui.type(EMAIL_FIELD, "");
    yield* ui.click(SEND);
    yield* ui.sees(Locator.text("メールアドレスを入力してください。"));
    yield* ui.expect(ALERT).toHaveText(GITHUB_FAILED);
  });
});
