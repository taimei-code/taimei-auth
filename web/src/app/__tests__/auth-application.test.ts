import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildAuthLoginUrl } from "@taimei-code/auth-client";
import { HtmlHead } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { canaryIconId } from "../../auth/canary-tokens";
import { passkeyBrowser } from "../../shared/__tests__/passkey-browser";
import { ALERT, answer, it, wire } from "../../shared/__tests__/screen";
import { membershipOnWire } from "../../shared/__tests__/wire-rows";
import { APP_ORIGIN, openAuthApp } from "./auth-app";

const AUTH_ORIGIN = "https://auth.taimei-code.com";
const APP_URL = "https://app.taimei-code.com/";

const RELEASED = "GET /api/released-features";
const SESSION = "GET /api/auth/get-session";
const SIGN_OUT = "POST /api/auth/sign-out";
const SEND_MAGIC_LINK = "POST /api/auth/sign-in/magic-link";
const MEMBERSHIPS = "GET /api/account/memberships";
const ACCEPT = "POST /api/account/accept-invitation";
const MFA_STATE = "GET /api/mfa/challenge";
const MFA_VERIFY = "POST /api/mfa/challenge/verify";
const PASSKEY_OPTIONS = "POST /api/passkey/sign-in/options";
const PASSKEY_VERIFY = "POST /api/passkey/sign-in/verify";

const form = HtmlLocator.role("form");
const email = HtmlLocator.label("メールアドレス");
const code = HtmlLocator.label("確認コード");
const companyName = HtmlLocator.label("事業所名");
const linkNamed = (name: string) => HtmlLocator.role("link", { name });
const inAlert = (text: string) => Locator.inside(ALERT, Locator.text(text));

const queryOf = (params: Record<string, string>) => new URLSearchParams(params).toString();
const targeting = (redirectUrl: string) =>
  queryOf({ service_name: "taimei", redirect_url: redirectUrl });
const SEARCH = targeting(APP_URL);
const FOREIGN_SEARCH = targeting("https://evil.example.com/");
const RETURN_TO = `${AUTH_ORIGIN}/account/security`;
const REAUTHENTICATE = `/auth/reauthenticate?${queryOf({ redirect_url: RETURN_TO })}`;
const ACCOUNT_SIGN_IN = `/auth?service_name=accounts&redirect_url=${encodeURIComponent(`${APP_ORIGIN}/account`)}`;
const REJECTED = "/auth/error?reason=invalid_redirect_url";

const member = membershipOnWire("company-a", "事業所A");
const companiesOf = (...memberships: ReadonlyArray<typeof member>) =>
  answer({ current_company_id: null, memberships });

describe("URL ごとの画面", () => {
  it.each([
    [`/auth/?${SEARCH}`, "ログイン", Locator.text("taimei にログイン")],
    [`/auth/signup?${SEARCH}`, "新規登録", Locator.text("taimei に登録")],
    [`/auth/signup/company?${SEARCH}`, "事業所の登録", companyName],
    [REAUTHENTICATE, "もう一度ログイン", Locator.text("taimei-auth にもう一度ログイン")],
    [
      "/auth/signup/accept-invitation",
      "招待の受諾",
      Locator.text("招待トークンが見つかりません。"),
    ],
    ["/auth/mfa", "多要素認証 (MFA)", HtmlLocator.role("heading", { name: "多要素認証 (MFA)" })],
  ])("%s は「%s」の画面と title を出す", function* ([url, pageName, locator]) {
    const { ui, title } = yield* openAuthApp(url, wire({ [MEMBERSHIPS]: companiesOf() }));
    yield* ui.sees(locator);
    expect(title()).toBe(`${pageName} | taimei-auth`);
  });

  const UNEXPECTED = [
    "エラーが発生しました",
    "予期せぬエラーが発生しました。時間を置いて再度お試しください。",
  ] as const;

  it.each([
    [
      "/auth/error?reason=signin_failed",
      "ログインに失敗しました",
      "ログイン処理中にエラーが発生しました。再度お試しください。",
    ],
    [
      "/auth/error/?reason=signup_already_completed",
      "サインアップ済みです",
      "既に登録済みのアカウントです。ログイン画面からログインしてください。",
    ],
    [
      REJECTED,
      "不正なリダイレクト URL",
      "リダイレクト先が許可されていません。ログインリクエストを発行したサービスから再度ログインしてください。",
    ],
    ["/auth/error?reason=bogus", ...UNEXPECTED],
    ["/auth/error", ...UNEXPECTED],
    ["/auth/no-such-page", ...UNEXPECTED],
    ["/no-such-page", ...UNEXPECTED],
    ["/", ...UNEXPECTED],
  ])("%s はエラー画面の「%s」を alert で出す", function* ([url, heading, description]) {
    const { ui, title } = yield* openAuthApp(url);
    yield* ui.sees(inAlert(heading), inAlert(description));
    expect(title()).toBe("エラー | taimei-auth");
  });

  it("エラー画面の document は canonical と og:url を持たず、html の既定の title は「taimei-auth」", function* () {
    const { head } = yield* openAuthApp("/auth/error");
    const { links, meta } = head<HtmlHead.HtmlHead>();
    const html = readFileSync(join(import.meta.dir, "../../../index.html"), "utf8");
    expect(links.filter((link) => link.attributes.rel === "canonical")).toEqual([]);
    expect(meta.filter((each) => each.property === "og:url")).toEqual([]);
    expect(html).toContain("<title>taimei-auth</title>");
    expect(html).not.toMatch(/canonical|og:url/);
  });

  it.each([
    [
      new URL(
        buildAuthLoginUrl({ authBaseUrl: APP_ORIGIN, service: "taimei", returnTo: APP_URL }),
      ).href.slice(APP_ORIGIN.length),
    ],
    [`/auth?${SEARCH}`],
    [`/auth/?${SEARCH}&utm_source=newsletter`],
    [`/auth/signup/?${SEARCH}&utm_source=newsletter`],
    ["/auth/signup/company?utm_source=newsletter"],
    [`${REAUTHENTICATE}&utm_source=newsletter`],
    ["/auth/error?reason=bogus"],
    ["/auth/signup/accept-invitation?invitation_token=tok&utm_source=newsletter"],
  ])("%s を開いても、URL を書き換えない", function* ([url]) {
    const { history } = yield* openAuthApp(url);
    expect(history.entries()).toEqual([url]);
  });

  it.each([
    ["/auth"],
    [`/auth?${FOREIGN_SEARCH}`],
    [`/auth/signup?${FOREIGN_SEARCH}`],
    [`/auth?${FOREIGN_SEARCH}&invitation_token=token-1`],
    ["/auth/reauthenticate"],
    [`/auth/reauthenticate?${queryOf({ redirect_url: APP_URL })}`],
  ])("%s は、履歴を積まずに不正なリダイレクト URL のエラー画面へ置き換える", function* ([url]) {
    const { ui, history } = yield* openAuthApp(url);
    yield* ui.sees(inAlert("不正なリダイレクト URL"));
    expect(history.entries()).toEqual([REJECTED]);
    expect(history.loaded()).toEqual([]);
  });

  it("別の画面から不正な戻り先の URL へ移っても、移った分の 1 件を置き換える", function* () {
    const { ui, history, go } = yield* openAuthApp("/auth/mfa");
    yield* go("/auth");
    yield* ui.sees(inAlert("不正なリダイレクト URL"));
    expect(history.entries()).toEqual(["/auth/mfa", REJECTED]);
  });
});

describe("画面の中の link", () => {
  const carried = queryOf({
    service_name: "accounts",
    redirect_url: `${AUTH_ORIGIN}/account?q=a b+c&d=日本`,
    sign_up_url: `${AUTH_ORIGIN}/auth/signup`,
    invitation_token: "tok/+=",
  });

  it.each([
    ["/auth", "新規登録", "/auth/signup"],
    ["/auth/signup", "ログイン", "/auth"],
  ])(
    "%s の「%s」は、宣言した search だけを引き継ぎ、同じ document の中を指す",
    function* ([from, name, to]) {
      const { ui, go, history } = yield* openAuthApp(`${from}?${carried}&error=signin_failed`);
      yield* ui.expect(linkNamed(name)).toHaveAttributes({ href: `${to}?${carried}`, rel: false });
      yield* go(`${to}?${carried}`);
      expect(history.entries().at(-1)).toBe(`${to}?${carried}`);
      expect(history.loaded()).toEqual([]);
    },
  );

  it("再認証の「元の画面へ戻る」は戻り先を指し、移ると document を読み直す", function* () {
    const { ui, go, history } = yield* openAuthApp(REAUTHENTICATE);
    yield* ui
      .expect(linkNamed("元の画面へ戻る"))
      .toHaveAttributes({ href: RETURN_TO, rel: "external" });
    yield* go(RETURN_TO);
    expect(history.loaded()).toEqual([RETURN_TO]);
  });

  it("MFA の「ログイン画面へ」は、戻り先の許可の一覧に無い host でもアカウント画面へ戻るログインを指す", function* () {
    const { ui } = yield* openAuthApp(
      "/auth/mfa",
      wire({ [MFA_STATE]: answer({ pending: false }) }),
    );
    yield* ui.expect(linkNamed("ログイン画面へ")).toHaveAttribute("href", ACCOUNT_SIGN_IN);
  });
});

describe("document を離れる行き先", () => {
  const COMPANY_SIGNUP = `/auth/signup/company?${SEARCH}`;
  const ACCEPT_AND_RETURN = `/auth/signup/accept-invitation?invitation_token=tok&${SEARCH}`;

  it.each([
    [COMPANY_SIGNUP, APP_URL],
    [`/auth/signup/company?${FOREIGN_SEARCH}`, "/account"],
    ["/auth/signup/company", "/account"],
    [ACCEPT_AND_RETURN, APP_URL],
    [`/auth/signup/accept-invitation?invitation_token=tok&${FOREIGN_SEARCH}`, "/account"],
  ])("%s は、所属の確認か招待の受諾が済むと %s へ document を置き換える", function* ([url, href]) {
    const api = wire({
      [MEMBERSHIPS]: companiesOf(member),
      [ACCEPT]: answer({ ok: true, company_id: "company-a" }),
    });
    const { left } = yield* openAuthApp(url, api);
    expect(left).toEqual([{ _tag: "ReplaceDocument", href }]);
  });

  it.each([[COMPANY_SIGNUP], [ACCEPT_AND_RETURN]])(
    "session の無い利用者が %s を開くと、ログインへ離れる",
    function* ([url]) {
      const { left, api } = yield* openAuthApp(url, wire({ [SESSION]: answer(null) }));
      expect(left).toEqual([{ _tag: "LeaveToSignIn" }]);
      expect([api.countOf(MEMBERSHIPS), api.countOf(ACCEPT)]).toEqual([0, 0]);
    },
  );

  it("事業所の登録でログアウトすると、「戻る」で戻れないように、末尾に / の無いログイン画面へ document を置き換える", function* () {
    const api = wire({ [MEMBERSHIPS]: companiesOf(), [SIGN_OUT]: answer({ success: true }) });
    const { ui, left } = yield* openAuthApp(COMPANY_SIGNUP, api);
    yield* ui.click(HtmlLocator.role("button", { name: "別のアカウントでログインする" }));
    expect(left).toEqual([{ _tag: "ReplaceDocument", href: ACCOUNT_SIGN_IN }]);
  });

  it("MFA のチャレンジを通ると、server の返した戻り先へ document を置き換える", function* () {
    const api = wire({
      [MFA_STATE]: answer({ pending: true }),
      [MFA_VERIFY]: answer({ redirect_url: APP_URL }),
    });
    const { ui, left } = yield* openAuthApp("/auth/mfa", api);
    yield* ui.type(code, "123456");
    yield* ui.submit(code);
    expect(left).toEqual([{ _tag: "ReplaceDocument", href: APP_URL }]);
  });

  it("パスキーでログインすると、server の返した遷移先へ document を置き換える", function* () {
    const assertion = {
      id: "Y3JlZA",
      rawId: "Y3JlZA",
      type: "public-key",
      response: { clientDataJSON: "e30", authenticatorData: "YQ", signature: "cw" },
      clientExtensionResults: {},
    };
    yield* passkeyBrowser({ get: () => Promise.resolve(assertion) });
    const api = wire({
      [PASSKEY_OPTIONS]: answer({ challenge: "Y2hhbGxlbmdl" }),
      [PASSKEY_VERIFY]: answer({ redirect_url: `${APP_URL}next` }),
    });
    const { ui, left } = yield* openAuthApp(`/auth?${SEARCH}`, api);
    yield* ui.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
    expect(left).toEqual([{ _tag: "ReplaceDocument", href: `${APP_URL}next` }]);
  });

  const TARGET_URL = `${APP_URL}dashboard?tab=1&x=2#top`;
  const acceptUrlAt = (origin: string) =>
    `${origin}/auth/signup/accept-invitation?${queryOf({ invitation_token: "token-1", service_name: "taimei", redirect_url: TARGET_URL })}`;
  const INVITED = `${targeting(TARGET_URL)}&invitation_token=token-1`;

  it.each([
    [`/auth?${INVITED}`, acceptUrlAt(APP_ORIGIN)],
    [`/auth/signup?${INVITED}`, acceptUrlAt(APP_ORIGIN)],
    [`/auth?${targeting(TARGET_URL)}`, TARGET_URL],
    [
      `/auth?${queryOf({ service_name: "accounts", redirect_url: acceptUrlAt(AUTH_ORIGIN) })}`,
      acceptUrlAt(AUTH_ORIGIN),
    ],
  ])("%s で送る Magic Link の callback は %s", function* ([url, callbackUrl]) {
    const api = wire({ [SEND_MAGIC_LINK]: answer({ status: true }) });
    const { ui } = yield* openAuthApp(url, api);
    if (url.startsWith("/auth/signup")) {
      yield* ui.type(HtmlLocator.label("お名前"), "山田 太郎");
    }
    yield* ui.type(email, "user@example.com");
    yield* ui.submit(form);
    yield* ui.sees(Locator.text("Magic Link を送信しました"));
    expect(api.bodyOf(SEND_MAGIC_LINK)).toMatchObject({ callbackURL: callbackUrl });
  });
});

describe("画面を移った時に残るものと消えるもの", () => {
  const OTHER_SEARCH = queryOf({
    service_name: "accounts",
    redirect_url: `${AUTH_ORIGIN}/account`,
  });

  it.each([
    [`/auth/signup?${SEARCH}`, ""],
    [`/auth?${OTHER_SEARCH}`, ""],
    [`/auth?${SEARCH}&error=signin_failed`, "user@example.com"],
  ])("ログイン画面で入力して %s へ移ると、メールアドレスは「%s」", function* ([to, value]) {
    const { ui, go } = yield* openAuthApp(`/auth?${SEARCH}`);
    yield* ui.type(email, "user@example.com");
    yield* go(to);
    yield* ui.expect(email).toHaveValue(value);
  });

  it("送信の途中で別の画面へ移ると、遅れて届いた結果で移った先を変えない", function* () {
    const api = wire({});
    const sending = api.hold(SEND_MAGIC_LINK);
    const { ui, go } = yield* openAuthApp(`/auth?${SEARCH}`, api);
    yield* ui.type(email, "user@example.com");
    yield* ui.submit(form);
    yield* go(`/auth/signup?${SEARCH}`);
    yield* sending.answer(Response.json({ status: true }));
    yield* ui.misses(Locator.text("Magic Link を送信しました"));
    yield* ui.enabled(email);
  });

  it("送信の途中で別の画面へ移って戻ると、入力を受け付ける空の画面を作り直す", function* () {
    const api = wire({});
    api.hold(SEND_MAGIC_LINK);
    const { ui, go, back } = yield* openAuthApp(`/auth?${SEARCH}`, api);
    yield* ui.type(email, "user@example.com");
    yield* ui.submit(form);
    yield* ui.expect(email).toBeDisabled(true);
    yield* go(`/auth/signup?${SEARCH}`);
    yield* back;
    yield* ui.enabled(email);
    yield* ui.expect(email).toHaveValue("");
  });

  it("MFA の確認コードを入れて別の画面へ移って戻ると、状態を読み直し、入れたコードを戻さない", function* () {
    const api = wire({ [MFA_STATE]: answer({ pending: true }) });
    const { ui, go, back } = yield* openAuthApp("/auth/mfa", api);
    yield* ui.type(code, "123456");
    yield* go("/auth/error");
    yield* back;
    yield* ui.expect(code).toHaveValue("");
    expect(api.countOf(MFA_STATE)).toBe(2);
  });

  it("MFA の状態の応答の前に移って戻ると、前の画面への応答を今の画面に使わない", function* () {
    const api = wire({});
    const state = api.hold(MFA_STATE);
    const { ui, go } = yield* openAuthApp("/auth/mfa", api);
    yield* go("/auth/error");
    yield* go("/auth/mfa");
    yield* state.answer(Response.json({ pending: false }));
    yield* ui.misses(linkNamed("ログイン画面へ"));
    yield* state.answer(Response.json({ pending: true }));
    yield* ui.sees(code);
  });

  it("事業所の登録の戻り先だけが違う URL へ移ると、前の戻り先への応答を捨てる", function* () {
    const api = wire({});
    const memberships = api.hold(MEMBERSHIPS);
    const { go, left } = yield* openAuthApp(
      `/auth/signup/company?${targeting(`${APP_URL}a`)}`,
      api,
    );
    yield* go(`/auth/signup/company?${targeting(`${APP_URL}b`)}`);
    yield* memberships.answer(companiesOf(member)());
    expect(left).toEqual([]);
    yield* memberships.answer(companiesOf(member)());
    expect(left).toEqual([{ _tag: "ReplaceDocument", href: `${APP_URL}b` }]);
  });

  it("理由の違うエラー画面へ移ると、新しい理由の文言に替わる", function* () {
    const { ui, go } = yield* openAuthApp("/auth/error?reason=signin_failed");
    yield* go("/auth/error?reason=signup_already_completed");
    yield* ui.sees(inAlert("サインアップ済みです"));
    yield* ui.misses(inAlert("ログインに失敗しました"));
  });

  it("画面を移ると、title も移った先の画面の名前に替わる", function* () {
    const { go, title } = yield* openAuthApp("/auth/error");
    yield* go("/auth/mfa");
    expect(title()).toBe("多要素認証 (MFA) | taimei-auth");
  });

  it("公開中の機能は起動の時に 1 回読み、画面を移っても読み直さない", function* () {
    const { go, api } = yield* openAuthApp("/auth/error");
    yield* go("/auth/mfa");
    expect(api.countOf(RELEASED)).toBe(1);
  });

  it("ログイン画面からほかの画面へ移ると、canary の favicon を外す", function* () {
    const { go, icons } = yield* openAuthApp(`/auth?${SEARCH}`, wire({}), "token-1");
    const canary = HtmlHead.link({
      rel: "icon",
      href: "/auth/canary-token/token-1.ico",
      type: "image/x-icon",
      key: canaryIconId,
    });
    expect(icons()).toEqual([canary]);
    yield* go(`/auth/signup?${SEARCH}`);
    expect(icons()).toEqual([canary]);
    yield* go(REAUTHENTICATE);
    expect(icons()).toEqual([canary]);
    yield* go("/auth/error");
    expect(icons()).toEqual([]);
  });
});
