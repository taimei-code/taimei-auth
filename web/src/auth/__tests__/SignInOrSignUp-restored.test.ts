import { afterEach, describe, expect } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { passkeyBrowser } from "../../shared/__tests__/passkey-browser";
import {
  ALERT,
  answer,
  button,
  it,
  networkDown,
  passes,
  screenOf,
  SPINNER,
  wire,
} from "../../shared/__tests__/screen";
import { RouteHref } from "../../shared/route-href";
import { OtherPageLink, SignInOrSignUpPage, type SignKind } from "../pages/SignInOrSignUp";

const ORIGIN = "https://auth.taimei-code.com";
const EMAIL = "user@example.com";
const GITHUB = "POST /api/auth/sign-in/social";
const MAGIC_LINK = "POST /api/auth/sign-in/magic-link";
const PASSKEY_OPTIONS = "POST /api/passkey/sign-in/options";

const GITHUB_SIGN_IN = button(/^GitHub/);
const SEND = button(/^Magic Link/);
const PASSKEY = button("パスキーでログイン");
const EMAIL_FIELD = HtmlLocator.label("メールアドレス");

const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

const stubWindow = () => {
  const stub = Object.assign(new EventTarget(), { location: { origin: ORIGIN } });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: stub });
  return stub;
};

const openTyped = Effect.fnUntraced(function* (kind: SignKind) {
  const shown = stubWindow();
  const api = wire({
    [GITHUB]: answer({ redirect: true, url: "https://github.com/login/oauth/authorize" }),
  });
  const { ui } = yield* screenOf(
    HtmlPlay.make(SignInOrSignUpPage.pipe(Component.provide(api.layer)), {
      kind,
      purpose: {
        type: "Ordinary",
        target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
      },
      origin: ORIGIN,
      canaryTokenId: undefined,
      otherPageLink: OtherPageLink.InApp({ href: RouteHref.make("/other") }),
    }),
    api,
  );
  yield* ui.type(EMAIL_FIELD, EMAIL);
  const showPage = ({ persisted }: Readonly<{ persisted: boolean }>) =>
    Effect.suspend(() => {
      shown.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
      return passes(0);
    });
  return { ui, api, showPage };
});

describe("「戻る」で browser が復元した画面", () => {
  it.each([
    ["ログイン", "SignIn"],
    ["新規登録", "SignUp"],
    ["再認証", "Reauthenticate"],
  ] as const)(
    "GitHub へ移った後に%sの画面が復元されると、入力を残したまま、もう一度手段を選べる",
    function* ([, kind]) {
      const { ui, api, showPage } = yield* openTyped(kind);
      yield* ui.click(GITHUB_SIGN_IN);
      yield* ui.blocked(GITHUB_SIGN_IN, SEND);
      yield* ui.expect(EMAIL_FIELD).toBeDisabled();
      yield* ui.expect(SPINNER).toHaveCount(1);
      yield* ui.sees(Locator.inside(GITHUB_SIGN_IN, SPINNER));

      yield* showPage({ persisted: true });

      yield* ui.enabled(GITHUB_SIGN_IN, SEND, EMAIL_FIELD);
      yield* ui.misses(SPINNER);
      yield* ui.expect(EMAIL_FIELD).toHaveValue(EMAIL);
      yield* ui.misses(ALERT);
      yield* ui.click(GITHUB_SIGN_IN);
      expect(api.countOf(GITHUB)).toBe(2);
    },
  );

  it("復元でない pageshow が届いても、GitHub へ移るまで送信中のままにする", function* () {
    const { ui, showPage } = yield* openTyped("SignIn");
    yield* ui.click(GITHUB_SIGN_IN);

    yield* showPage({ persisted: false });

    yield* ui.blocked(GITHUB_SIGN_IN, SEND);
  });

  it("GitHub の認証を始める応答を待つ間に復元されても、もう一度は送れず、届いた失敗を出す", function* () {
    const { ui, api, showPage } = yield* openTyped("SignIn");
    const gitHub = api.hold(GITHUB);
    yield* ui.click(GITHUB_SIGN_IN);

    yield* showPage({ persisted: true });

    yield* ui.blocked(GITHUB_SIGN_IN, SEND);
    yield* gitHub.answer(networkDown);
    yield* ui.expect(ALERT).toHaveCount(1);
    yield* ui.enabled(GITHUB_SIGN_IN, SEND, EMAIL_FIELD);
  });

  it("Magic Link の応答を待つ間に復元されても、もう一度は送れず、届いた応答で送信済みの文を出す", function* () {
    const { ui, api, showPage } = yield* openTyped("SignIn");
    const magicLink = api.hold(MAGIC_LINK);
    yield* ui.click(SEND);

    yield* showPage({ persisted: true });

    yield* ui.blocked(GITHUB_SIGN_IN, SEND);
    yield* magicLink.answer(Response.json({ status: true }));
    yield* ui.sees(Locator.text(`${EMAIL} に Magic Link を送信しました。`));
  });

  it("パスキーの応答を待つ間に復元されても、もう一度は送れず、届いた失敗を出す", function* () {
    yield* passkeyBrowser();
    const { ui, api, showPage } = yield* openTyped("SignIn");
    const options = api.hold(PASSKEY_OPTIONS);
    yield* ui.click(PASSKEY);

    yield* showPage({ persisted: true });

    yield* ui.blocked(GITHUB_SIGN_IN, SEND, PASSKEY);
    yield* options.answer(Response.json({}, { status: 500 }));
    yield* ui.expect(ALERT).toHaveCount(1);
    yield* ui.enabled(GITHUB_SIGN_IN, SEND, PASSKEY);
  });
});
