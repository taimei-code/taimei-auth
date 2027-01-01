import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  networkDown,
  refused,
  responseLimitPasses,
  type Reply,
  screenOf,
  SELF,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { addedCompany, membershipOnWire } from "../../shared/__tests__/wire-rows";
import { SignUpCompanyPage, SignUpCompanyPageEvents } from "../pages/SignUpCompany";

const SESSION = "GET /api/auth/get-session";
const MEMBERSHIPS = "GET /api/account/memberships";
const CREATE = "POST /api/account/companies";
const SIGN_OUT = "POST /api/auth/sign-out";

const NAME = HtmlLocator.label("事業所名");
const CORPORATE = HtmlLocator.role("radio", { name: "法人" });
const PERSONAL = HtmlLocator.role("radio", { name: "個人事業主" });
const SUBMIT = button("事業所を作成");
const SWITCH_ACCOUNT = button("別のアカウントでログインする");
const STATUS = HtmlLocator.role("status");
const NAME_ERROR = Locator.text("事業所名を入力してください。");

const REDIRECT_URL = "https://app.taimei-code.com/dashboard";
const CREATE_FAILED = "事業所登録に失敗しました";
const CONFIRMED = SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL });

const memberships = (companyIds: ReadonlyArray<string>) =>
  answer({
    current_company_id: null,
    memberships: companyIds.map((companyId) => membershipOnWire(companyId)),
  });

const signUpApi = (routes: Readonly<Record<string, Reply>> = {}) =>
  wire({
    [MEMBERSHIPS]: memberships([]),
    [CREATE]: answer(addedCompany("株式会社サンプル")),
    [SIGN_OUT]: answer({ success: true }),
    ...routes,
  });

const openSignUp = (api = signUpApi()) =>
  screenOf(
    HtmlPlay.make(SignUpCompanyPage.pipe(Component.provide(api.layer)), {
      redirectUrl: REDIRECT_URL,
    }),
    api,
  );

const typedForm = Effect.gen(function* () {
  const opened = yield* openSignUp();
  yield* opened.ui.type(NAME, "株式会社サンプル");
  return opened;
});

describe("事業所の登録を開く前の確認", () => {
  it("確認の間は読み込み中だけを出す", function* () {
    const api = signUpApi();
    const session = api.hold(SESSION);
    const { ui } = yield* openSignUp(api);
    yield* ui.sees(STATUS, Locator.text("読み込み中…"));
    yield* ui.misses(NAME, SUBMIT);
    yield* session.answer(Response.json({ session: { id: "session-1" }, user: SELF }));
    yield* ui.misses(STATUS);
    yield* ui.sees(SUBMIT);
  });

  it.each([
    ["所属が 0 件", {}],
    ["session の確認の通信に失敗した", { [SESSION]: networkDown }],
    ["session の確認が 500 を返した", { [SESSION]: () => new Response(null, { status: 500 }) }],
    ["所属の取得に失敗した", { [MEMBERSHIPS]: () => new Response(null, { status: 500 }) }],
  ])("%s時は、form を出す", function* ([, routes]) {
    const { ui, emitted } = yield* openSignUp(signUpApi(routes));
    yield* ui.sees(SUBMIT);
    expect(emitted).toEqual([]);
  });

  it("session が無い時は、form を出さずにログインを頼む", function* () {
    const { ui, api, emitted } = yield* openSignUp(signUpApi({ [SESSION]: answer(null) }));
    yield* ui.misses(SUBMIT);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
    expect(api.countOf(MEMBERSHIPS)).toBe(0);
  });

  it("所属が 1 件以上ある時は、form を出さずに application へ知らせる", function* () {
    const { ui, api, emitted } = yield* openSignUp(
      signUpApi({ [MEMBERSHIPS]: memberships(["company-a"]) }),
    );
    yield* ui.misses(SUBMIT);
    expect(emitted).toEqual([CONFIRMED]);
    expect(api.countOf(MEMBERSHIPS)).toBe(1);
  });

  it("form は、見出し、説明、個人事業主を選んだ事業形態、作成、URL の注意、別のアカウントの button を出す", function* () {
    const { ui } = yield* openSignUp();
    yield* ui.sees(
      HtmlLocator.role("heading", { name: "事業所を登録してください" }),
      Locator.text("taimei では事業所単位で課金 / メンバー管理を行います。"),
      Locator.text("法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)"),
      HtmlLocator.role("form", { name: "事業所登録フォーム" }),
      HtmlLocator.role("group", { name: "事業形態" }),
      Locator.text("URL が auth.taimei-code.com であることを確認してください"),
    );
    yield* ui.expect(NAME).toHaveAttributes({
      placeholder: "例: 株式会社サンプル / 山田太郎",
      "aria-describedby": "company-name-hint",
    });
    yield* ui.expect(PERSONAL).toBeChecked();
    yield* ui.expect(CORPORATE).toBeChecked(false);
    yield* ui.enabled(SUBMIT, SWITCH_ACCOUNT);
  });
});

describe("事業所の登録", () => {
  it("名前の前後の空白を除いて選んだ事業形態と一緒に送り、成功で戻り先を知らせる", function* () {
    const { ui, api, emitted } = yield* typedForm;
    yield* ui.type(NAME, "  株式会社サンプル  ");
    yield* ui.click(CORPORATE);
    yield* ui.expect(CORPORATE).toBeChecked();
    yield* ui.click(SUBMIT);
    expect(api.bodyOf(CREATE)).toEqual({ name: "株式会社サンプル", org_code: "CORPORATE" });
    expect(emitted).toEqual([CONFIRMED]);
  });

  it("空白だけの名前は送らず、入力を促して欄へ focus を移す", function* () {
    const { ui, api } = yield* openSignUp();
    yield* ui.type(NAME, "   ");
    yield* ui.misses(NAME_ERROR);
    yield* ui.click(SUBMIT);
    yield* ui.sees(NAME_ERROR);
    yield* ui.expect(NAME).toBeFocused();
    expect(api.countOf(CREATE)).toBe(0);
  });

  it("送信中は、名前と事業形態の入力を受け付けない", function* () {
    const { ui, api } = yield* typedForm;
    api.hold(CREATE);
    yield* ui.click(SUBMIT);
    yield* ui.expect(NAME).toBeDisabled();
    yield* ui.expect(PERSONAL).toBeDisabled();
  });

  it("別のタブで作成済み (AlreadyExists) なら、失敗を出さずに戻り先を知らせる", function* () {
    const { ui, api, emitted } = yield* typedForm;
    api.on(CREATE, refused("AlreadyExists"));
    yield* ui.click(SUBMIT);
    yield* ui.misses(ALERT);
    expect(emitted).toEqual([CONFIRMED]);
  });
});

describeOperation("事業所の登録", {
  open: () => typedForm,
  start: { form: Locator.tag("form"), button: SUBMIT },
  request: CREATE,
  failures: [["Unexpected", CREATE_FAILED]],
  timedOut: TIMED_OUT,
  shows: ({ ui, api, emitted }, text) =>
    Effect.gen(function* () {
      yield* ui.expect(ALERT).toHaveText(text);
      yield* ui.expect(NAME).toHaveValue("株式会社サンプル");
      yield* ui.enabled(NAME, SUBMIT);
      expect(emitted).toEqual([]);
      yield* ui.click(SUBMIT);
      expect(api.countOf(CREATE)).toBe(2);
    }),
});

describe("別のアカウントでログインする", () => {
  it("ログアウトできたら application へ知らせ、続けて 2 回押しても 1 回だけ送る", function* () {
    const { ui, api, emitted } = yield* openSignUp();
    const signOut = api.hold(SIGN_OUT);
    yield* ui.clickTwiceAtOnce(SWITCH_ACCOUNT);
    expect(api.countOf(SIGN_OUT)).toBe(1);
    yield* ui.blocked(SWITCH_ACCOUNT);
    yield* signOut.answer(Response.json({ success: true }));
    expect(emitted).toEqual([SignUpCompanyPageEvents.SignedOut()]);
  });

  it("作成に失敗した後のログアウトの失敗は、作成の文言を消してログアウトの文言を出し、次の作成で消す", function* () {
    const { ui, api, emitted } = yield* typedForm;
    api.on(CREATE, () => new Response(null, { status: 500 }));
    api.on(SIGN_OUT, () => new Response(null, { status: 500 }));
    yield* ui.click(SUBMIT);
    yield* ui.click(SWITCH_ACCOUNT);
    yield* ui
      .expect(ALERT)
      .toHaveText("ログアウトに失敗しました。しばらくしてから再度お試しください。");
    expect(emitted).toEqual([]);
    api.hold(CREATE);
    yield* ui.click(SUBMIT);
    yield* ui.misses(ALERT);
  });

  it("ログアウトの応答が返らないと、上限の時間で待つのをやめ、済んだか確かめられなかった旨を出し、押し直せる", function* () {
    const { ui, api, emitted } = yield* openSignUp();
    api.hold(SIGN_OUT);
    yield* ui.click(SWITCH_ACCOUNT);
    yield* responseLimitPasses;
    yield* ui.expect(ALERT).toHaveText(TIMED_OUT);
    yield* ui.enabled(SWITCH_ACCOUNT);
    expect(emitted).toEqual([]);
  });

  it("ログアウト中に作成を送っても、ログアウトは押せないまま、重ねて送らない", function* () {
    const { ui, api } = yield* typedForm;
    api.hold(SIGN_OUT);
    api.hold(CREATE);
    yield* ui.click(SWITCH_ACCOUNT);
    yield* ui.click(SUBMIT);
    yield* ui.blocked(SWITCH_ACCOUNT);
    expect(api.countOf(SIGN_OUT)).toBe(1);
  });
});
