import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { HtmlHead } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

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
  SPINNER,
  TIMED_OUT,
} from "../../shared/__tests__/screen";
import { ACCOUNT_ROUTER } from "../account/route";
import {
  accountWire,
  ADD_COMPANY,
  ADDED_COMPANY,
  COMPANIES,
  COMPANY_A,
  COMPANY_B,
  companyName,
  DELETE_A,
  DELETION_DIALOG,
  email,
  exactly,
  heading,
  INVITE,
  LEAVE_B,
  leaveOf,
  logout,
  MEMBERS,
  MEMBERS_A,
  MEMBERSHIPS,
  memberships,
  NOT_OWNER,
  openAccountApp,
  RELEASED_FEATURES,
  rowOf,
  SECURITY,
  SETTINGS,
  SIGN_OUT,
  SWITCH_COMPANY,
  switcher,
  switchOf,
  UPDATE_USER,
} from "./account-app";

const SIGN_IN = { _tag: "LeaveToSignIn" } as const;

const UNAVAILABLE = "事業所の情報を取得できませんでした。";
const UNSELECTED = "事業所を選択してください";
const SWITCH_FAILED = "事業所を切り替えられませんでした。";
const RELOAD_FAILED = "表示の更新に失敗しました。ページを再読み込みしてください。";

const NAVIGATION = HtmlLocator.role("navigation", { name: "アカウントのメニュー" });
const navLink = (name: string) => HtmlLocator.role("link", { name });
const onPage = (text: string) => Locator.inside(HtmlLocator.role("main"), exactly(text));

const PAGES = [
  ["所属事業所", COMPANIES, "オーナー ・ 法人"],
  ["メンバー", MEMBERS, "user-mate@example.com"],
  ["事業所設定", SETTINGS, "事業所名と事業形態の編集"],
  ["プロフィール", "/account", "プロフィール写真"],
  ["セキュリティ", SECURITY, "リカバリーコードの残り: 7 個"],
  ["セッション", "/account/sessions", "Firefox on Linux"],
  ["連携アカウント", "/account/connections", "12345"],
] as const;

const serverError = () => new Response(null, { status: 500 });
const never = () => new Promise<Response>(() => {});

const switchedToB = Effect.fnUntraced(function* (path: string, reloaded: Reply) {
  const app = yield* openAccountApp(path);
  app.api.on(MEMBERSHIPS, reloaded);
  yield* app.ui.change(switcher, COMPANY_B.company_id);
  return app;
});

const deletingA = Effect.fnUntraced(function* (reloaded: Reply) {
  const app = yield* openAccountApp(SETTINGS);
  app.api.on(MEMBERSHIPS, reloaded);
  yield* app.ui.click(button("削除する"));
  yield* app.ui.click(Locator.inside(DELETION_DIALOG, button("削除する")));
  return app;
});

describe("アカウント管理画面を開く", () => {
  it("事業所の状態が届くまで読み込み中だけを出し、状態と公開中の機能は 1 回ずつ読む", function* () {
    const api = accountWire();
    const state = api.hold(MEMBERSHIPS);
    const { ui } = yield* openAccountApp("/account", api);
    yield* ui.sees(HtmlLocator.role("status"));
    yield* ui.misses(heading("プロフィール"), logout);
    yield* state.answer(memberships(COMPANY_A.company_id)());
    yield* ui.sees(heading("プロフィール"), logout);
    expect([api.countOf(MEMBERSHIPS), api.countOf(RELEASED_FEATURES)]).toEqual([1, 1]);
  });

  it.each([
    ["session が無い", refused("Unauthorized"), SIGN_IN],
    ["所属が 1 件も無い", memberships(null, []), { _tag: "LeaveToCompanySignup" }],
  ])("%s時は、画面を出さずに document を離れる", function* ([, reply, left]) {
    const app = yield* openAccountApp("/account", accountWire({ [MEMBERSHIPS]: reply }));
    yield* app.ui.sees(HtmlLocator.role("status"));
    expect(app.left).toEqual([left]);
  });

  it.each([
    ["通信が失敗した", MEMBERS, networkDown, UNAVAILABLE],
    [
      "現在の事業所があるのに所属が無い",
      COMPANIES,
      memberships(COMPANY_A.company_id, []),
      UNAVAILABLE,
    ],
    [
      "応答が時間切れになった",
      SETTINGS,
      never,
      `${UNAVAILABLE}応答が時間切れになりました。ページを再読み込みしてください。`,
    ],
  ])(
    "最初の読み込みで%s時は、移らずに枠を出し、事業所の画面に取得できなかった旨を出す",
    function* ([, path, reply, text]) {
      const app = yield* openAccountApp(path, accountWire({ [MEMBERSHIPS]: reply }));
      yield* responseLimitPasses;
      yield* app.ui.sees(onPage(text), logout);
      yield* app.ui.misses(switcher, Locator.text("事業所が見つかりません。"), rowOf("事業所A"));
      expect(app.left).toEqual([]);
    },
  );

  it("事業所の状態を読めなくても、セッションの画面は開き、取得できなかった旨を出さない", function* () {
    const api = accountWire({ [MEMBERSHIPS]: networkDown });
    const { ui } = yield* openAccountApp("/account/sessions", api);
    yield* ui.sees(heading("セッション"), Locator.text("Firefox on Linux"));
    yield* ui.misses(Locator.text(UNAVAILABLE));
  });

  it.each([
    ["所属の一覧に無い", "company-x", [COMPANY_A, COMPANY_B]],
    ["まだ無い", null, [COMPANY_A, COMPANY_B]],
    ["まだ無く、所属が 1 件の", null, [COMPANY_B]],
  ])(
    "現在の事業所が%s時は、枠と画面で選択を求め、選ぶと切り替えられる",
    function* ([, id, companies]) {
      const api = accountWire({ [MEMBERSHIPS]: memberships(id, companies) });
      const { ui, visit } = yield* openAccountApp(MEMBERS, api);
      yield* ui.sees(onPage(UNSELECTED));
      yield* ui.expect(switcher).toHaveValue("");
      yield* ui.enabled(switcher);
      yield* visit(SETTINGS);
      yield* ui.sees(onPage(UNSELECTED));
      yield* visit(COMPANIES);
      yield* ui.sees(...companies.map((company) => switchOf(company.company_name)));
      yield* ui.change(switcher, COMPANY_B.company_id);
      expect(api.bodyOf(SWITCH_COMPANY)).toEqual({ company_id: COMPANY_B.company_id });
    },
  );

  it.each([
    ["2 件なら欄", [COMPANY_A, COMPANY_B], 1],
    ["1 件なら名前だけ", [COMPANY_A], 0],
  ])("枠は現在の事業所の事業形態と役割を出し、所属が%sを出す", function* ([, companies, selects]) {
    const api = accountWire({ [MEMBERSHIPS]: memberships(COMPANY_A.company_id, companies) });
    const { ui } = yield* openAccountApp("/account/sessions", api);
    yield* ui.sees(Locator.text("現在の事業所"), Locator.text("法人 ・ オーナー"));
    yield* ui.expect(switcher).toHaveCount(selects);
    yield* ui.expect(Locator.text("事業所A")).toExist();
    yield* ui.misses(SPINNER);
  });
});

describe("URL と画面", () => {
  it.each([
    ["末尾の / を持つプロフィール", "/account/"],
    ["末尾の / を持つセッション", "/account/sessions/"],
    ["未知の search の key を持つプロフィール", "/account?utm_source=newsletter"],
    ["未知の search の key を持つメンバー", "/account/members?service_name=taimei&utm_source=n"],
  ])("%sの URL を開いても、URL を書き換えない", function* ([, url]) {
    const app = yield* openAccountApp(url);
    yield* app.ui.sees(logout);
    expect(app.history.entries()).toEqual([url]);
  });

  it.each([["/account/no-such-page"], ["/account/members/extra"]])(
    "知らない path の %s は、枠を出さずに既定のエラーの文言を出す",
    function* ([path]) {
      const { ui } = yield* openAccountApp(path);
      yield* ui.sees(Locator.text("エラーが発生しました"));
      yield* ui.misses(logout);
    },
  );

  it("読み込み中に URL が替わると、読み込みが済んだ時に新しい URL の画面を開く", function* () {
    const api = accountWire();
    const state = api.hold(MEMBERSHIPS);
    const { ui, visit } = yield* openAccountApp("/account", api);
    yield* visit("/account/sessions");
    yield* state.answer(memberships(COMPANY_A.company_id)());
    yield* ui.sees(heading("セッション"));
    yield* ui.misses(heading("プロフィール"));
  });

  it.each([
    ["セッション", "/account/sessions", "GET /api/auth/list-sessions"],
    ["連携アカウント", "/account/connections", "GET /api/auth/list-accounts"],
  ])(
    "%sの画面を session が切れた状態で開くと、取得の失敗を出さずに、ログイン画面へ 1 回だけ移る",
    function* ([, path, request]) {
      const app = yield* openAccountApp(
        path,
        accountWire({
          [request]: () => Response.json({ message: "Unauthorized" }, { status: 401 }),
        }),
      );
      yield* app.ui.misses(ALERT);
      expect(app.left).toEqual([{ _tag: "LeaveToSignIn" }]);
    },
  );

  it("画面の中の移動は履歴に積み、アカウント管理画面の外の path は document を読み直す", function* () {
    const app = yield* openAccountApp("/account");
    yield* app.visit("/account/connections");
    yield* app.visit("/auth/");
    expect(app.history.entries()).toEqual(["/account", "/account/connections"]);
    expect(app.history.loaded()).toEqual(["/auth/"]);
  });

  it.each(PAGES)(
    "%s へ移ると、内容と title を出し、そのリンクだけを表示中にして、本文の見出しへ 1 回だけ focus を移す",
    function* ([name, path, shown]) {
      const app = yield* openAccountApp(path === SECURITY ? "/account" : SECURITY);
      expect(app.titleFocuses()).toBe(0);
      yield* app.visit(path);
      yield* app.ui.sees(heading(name), Locator.text(shown));
      expect(app.titleFocuses()).toBe(1);
      expect(app.head<HtmlHead.HtmlHead>().title).toBe(`${name} | taimei-auth`);
      for (const [other, href] of PAGES) {
        const link = app.ui.expect(Locator.inside(NAVIGATION, navLink(other)));
        yield* link.toHaveAttribute("href", href);
        yield* link.toHaveAttribute("aria-current", other === name ? "page" : false);
      }
      yield* app.ui.expect(navLink(name)).toHaveAttribute("data-active", "");
      yield* app.ui.expect(navLink(name)).toHaveAttribute("class", /data-\[active\]:font-semibold/);
    },
  );

  it("「本文へ移動」を押すと、画面を移らずに本文の見出しへ focus を移す", function* () {
    const app = yield* openAccountApp(SECURITY);
    yield* app.ui.click(button("本文へ移動"));
    expect(app.titleFocuses()).toBe(1);
    expect(app.history.entries()).toEqual([SECURITY]);
  });

  test("router は focus を動かさない (見出しへ移すのは application で、router が後から document の先頭へ戻すと消える。Router.memory は focus を動かさないので画面の移動では見えない)", () => {
    expect(ACCOUNT_ROUTER.focus).toBe(false);
  });

  it("メンバーの画面は、戻り先の query だけが違う URL へ移ると入れ直して新しい戻り先で招待し、同じ URL へは入れ直さない。重ねた query は後の値を使う", function* () {
    const target = { service_name: "taimei", redirect_url: "https://app.taimei-code.com/a" };
    const url = `${MEMBERS}?service_name=x&redirect_url=y&${new URLSearchParams(target)}`;
    const app = yield* openAccountApp(url);
    const invite = () => app.ui.click(button("招待する"));
    yield* app.ui.type(email, "new@example.com");
    yield* app.visit(url);
    yield* app.ui.expect(email).toHaveValue("new@example.com");
    yield* invite();
    expect(app.api.bodyOf(INVITE)).toMatchObject({ redirect_target: target });
    expect(app.api.countOf(MEMBERS_A)).toBe(1);
    yield* app.visit(MEMBERS);
    expect(app.api.countOf(MEMBERS_A)).toBe(2);
    yield* app.ui.type(email, "new@example.com");
    yield* invite();
    expect(app.api.bodyOf(INVITE)).not.toHaveProperty("redirect_target");
  });

  it("削除の確認の dialog を開いたまま別の画面へ移ると、dialog と背景が消え、事業所の状態を読み直さない", function* () {
    const app = yield* openAccountApp(SETTINGS);
    yield* app.ui.click(button("削除する"));
    yield* app.ui.sees(DELETION_DIALOG);
    yield* app.visit(SECURITY);
    yield* app.ui.sees(heading("セキュリティ"), logout);
    yield* app.ui.misses(DELETION_DIALOG, Locator.attr("data-dialog-backdrop"));
    expect(app.api.countOf(MEMBERSHIPS)).toBe(1);
  });
});

describe("枠のメニュー", () => {
  it("事業所とアカウントの 2 つの群に、画面への link を決まった順に並べ、今の画面だけを強調する", function* () {
    const { ui } = yield* openAccountApp(MEMBERS);
    const menu = HtmlLocator.role("navigation", { name: "アカウントのメニュー" });
    yield* ui
      .expect(menu)
      .toHaveText(
        "事業所所属事業所メンバー事業所設定アカウントプロフィールセキュリティセッション連携アカウント",
      );
    const active = Locator.inside(menu, Locator.attr("data-active"));
    yield* ui.expect(active).toHaveCount(1);
    yield* ui.expect(active).toHaveText("メンバー");
  });
});

describe("枠のログアウト", () => {
  it("ログアウトに成功すると、知らせを出さずに / へ document を置き換え、続けて 2 回押しても 1 回だけ送る", function* () {
    const app = yield* openAccountApp("/account");
    const signOut = app.hold(SIGN_OUT);
    yield* app.ui.clickTwiceAtOnce(logout);
    yield* app.ui.blocked(logout);
    yield* signOut.answer(Response.json({ success: true }));
    yield* app.ui.misses(HtmlLocator.role("alertdialog"), HtmlLocator.role("dialog"));
    expect(app.api.countOf(SIGN_OUT)).toBe(1);
    expect(app.left).toEqual([{ _tag: "ReplaceDocument", href: "/" }]);
  });

  it("ログアウトに失敗すると、しばらくしてから再度試すよう知らせ、押し直せる", function* () {
    const app = yield* openAccountApp("/account", accountWire({ [SIGN_OUT]: serverError }));
    yield* app.ui.click(logout);
    yield* app.ui.sees(exactly("ログアウトに失敗しました。しばらくしてから再度お試しください。"));
    yield* app.ui.click(logout);
    expect(app.api.countOf(SIGN_OUT)).toBe(2);
    expect(app.left).toEqual([]);
  });
});

describe("page からの知らせ", () => {
  it.each([
    ["成功", answer({ status: true }), "保存しました。"],
    ["失敗", serverError, "保存に失敗しました。"],
  ])("プロフィールの保存の%sを通知する", function* ([, reply, text]) {
    const { ui } = yield* openAccountApp("/account", accountWire({ [UPDATE_USER]: reply }));
    yield* ui.click(button("保存"));
    yield* ui.sees(exactly(text));
  });

  it("退会の要求で session が切れていたら、ログイン画面へ移る", function* () {
    const api = accountWire({ "POST /api/account/delete": refused("Unauthorized") });
    const app = yield* openAccountApp("/account", api);
    yield* app.ui.click(button("退会する"));
    yield* app.ui.click(button("退会を確定する"));
    expect(app.left).toEqual([SIGN_IN]);
  });

  it.each([
    ["MFA の有効化", "POST /api/account/mfa/enroll", "有効にする"],
    ["パスキーの登録", "POST /api/account/passkeys/registration-options", "登録する"],
  ])("%sが再認証を求めると、再認証の入口へ移る", function* ([, request, label]) {
    yield* passkeyBrowser({ create: () => Promise.resolve({}) });
    const api = accountWire({
      "GET /api/account/mfa": answer({ enabled: false, recovery_codes_remaining: 0 }),
      [request]: refused("ReauthenticationRequired"),
    });
    const app = yield* openAccountApp(SECURITY, api);
    yield* app.ui.click(button(label));
    expect(app.left).toEqual([{ _tag: "LeaveToReauthentication" }]);
  });
});

describe("現在の事業所の切り替え", () => {
  it("枠で別の事業所を選ぶと切り替えを 1 回だけ送り、済むまで欄と一覧の「切替」を止めて印を出し、成功の後に状態を読み直す", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const switching = app.hold(SWITCH_COMPANY);
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    yield* app.ui.blocked(switcher, switchOf("事業所B"));
    yield* app.ui.sees(SPINNER);
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    app.api.on(MEMBERSHIPS, memberships(COMPANY_B.company_id));
    yield* switching.answer(Response.json({ ok: true, company_id: COMPANY_B.company_id }));
    yield* app.ui.expect(switcher).toHaveValue(COMPANY_B.company_id);
    yield* app.ui.enabled(switcher);
    yield* app.ui.misses(SPINNER);
    expect(app.api.bodyOf(SWITCH_COMPANY)).toEqual({ company_id: COMPANY_B.company_id });
    expect([app.api.countOf(SWITCH_COMPANY), app.api.countOf(MEMBERSHIPS)]).toEqual([1, 2]);
  });

  it("一覧の「切替」を押すと、その事業所への切り替えを送り、行に印を出し、済むと選択中がその行に移る", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const switching = app.hold(SWITCH_COMPANY);
    yield* app.ui.click(switchOf("事業所B"));
    yield* app.ui.sees(Locator.inside(rowOf("事業所B"), SPINNER));
    yield* app.ui.blocked(switcher);
    app.api.on(MEMBERSHIPS, memberships(COMPANY_B.company_id));
    yield* switching.answer(Response.json({ ok: true, company_id: COMPANY_B.company_id }));
    yield* app.ui.sees(switchOf("事業所A"), Locator.inside(rowOf("事業所B"), exactly("選択中")));
    yield* app.ui.misses(switchOf("事業所B"));
    expect(app.api.bodyOf(SWITCH_COMPANY)).toEqual({ company_id: COMPANY_B.company_id });
  });

  it.each([
    ["今の事業所", COMPANY_A.company_id],
    ["所属に無い事業所", "company-x"],
  ])("%sを選んでも、切り替えを送らない", function* ([, id]) {
    const app = yield* openAccountApp("/account/sessions");
    yield* app.ui.change(switcher, id);
    yield* app.ui.enabled(switcher);
    expect(app.api.countOf(SWITCH_COMPANY)).toBe(0);
  });

  it.each([
    ["別の事業所になると、読み直す", memberships(COMPANY_B.company_id), 2],
    [
      "同じ事業所で役割が変わると、読み直す",
      memberships(COMPANY_A.company_id, [{ ...COMPANY_A, role: "ADMIN" }, COMPANY_B]),
      2,
    ],
    ["事業所も役割も変わらないと、読み直さない", memberships(COMPANY_A.company_id), 1],
  ])("公開中の機能は、現在の事業所が%s", function* ([, reloaded, reads]) {
    const { api } = yield* switchedToB("/account/sessions", reloaded);
    expect(api.countOf(RELEASED_FEATURES)).toBe(reads);
  });

  it.each([
    ["拒まれる", refused("Forbidden"), SWITCH_FAILED],
    ["時間切れになる", never, TIMED_OUT],
  ])("切り替えが%sと、その旨を知らせて欄を戻し、状態を読み直さない", function* ([, reply, text]) {
    const app = yield* openAccountApp(
      "/account/sessions",
      accountWire({ [SWITCH_COMPANY]: reply }),
    );
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    if (reply === never) {
      yield* responseLimitPasses;
    }
    yield* app.ui.sees(exactly(text));
    yield* app.ui.expect(switcher).toHaveValue(COMPANY_A.company_id);
    yield* app.ui.enabled(switcher);
    yield* app.ui.misses(SPINNER);
    expect(app.api.countOf(MEMBERSHIPS)).toBe(1);
  });

  it("切り替えの途中に知らない path へ移っても、切り替えの失敗をその場で知らせる", function* () {
    const app = yield* openAccountApp("/account");
    const switching = app.hold(SWITCH_COMPANY);
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    yield* app.visit("/account/no-such-page");
    yield* switching.answer(refused("Forbidden"));
    yield* app.ui.sees(Locator.text("エラーが発生しました"), exactly(SWITCH_FAILED));
  });

  it.each([
    ["切り替え", SWITCH_COMPANY],
    ["読み直し", MEMBERSHIPS],
  ])("%sで session が切れていたら、ログイン画面へ移る", function* ([, request]) {
    const app = yield* openAccountApp("/account");
    app.api.on(request, refused("Unauthorized"));
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    expect(app.left).toEqual([SIGN_IN]);
  });
});

describe("事業所の状態の読み直し", () => {
  it.each([
    ["失敗する", serverError, `事業所を切り替えましたが、${RELOAD_FAILED}`],
    [
      "時間切れになる",
      never,
      "事業所を切り替えましたが、表示の更新が時間切れになりました。ページを再読み込みしてください。",
    ],
  ])(
    "切り替えの後の読み直しが%sと、前の表示を残して再読み込みを頼み、操作を戻す",
    function* ([, reply, text]) {
      const { ui } = yield* switchedToB(COMPANIES, reply);
      if (reply === never) {
        yield* responseLimitPasses;
      }
      yield* ui.sees(exactly(text));
      yield* ui.expect(switcher).toHaveValue(COMPANY_A.company_id);
      yield* ui.enabled(switcher, leaveOf("事業所A"), switchOf("事業所B"));
    },
  );

  it("読み直した所属が 1 件も無いと、枠の欄を消して、事業所が見つからないと出す", function* () {
    const app = yield* switchedToB(MEMBERS, memberships(null, []));
    yield* app.ui.sees(onPage("事業所が見つかりません。"), logout);
    yield* app.ui.misses(switcher, Locator.text("現在の事業所"));
    expect(app.left).toEqual([]);
  });

  const runningTwoReloads = Effect.fnUntraced(function* () {
    const app = yield* openAccountApp(COMPANIES);
    const leave = app.hold(LEAVE_B);
    const add = app.hold(ADD_COMPANY);
    yield* app.ui.click(leaveOf("事業所B"));
    yield* app.ui.click(button("事業所を追加"));
    yield* app.ui.type(companyName, "新事業所");
    yield* app.ui.click(button("作成する"));
    const older = app.hold(MEMBERSHIPS);
    yield* leave.answer(Response.json({ ok: true, account_deleted: false }));
    const newer = app.hold(MEMBERSHIPS);
    yield* add.answer(Response.json(ADDED_COMPANY));
    return { app, older, newer };
  });

  it.each([
    ["成功する", memberships(COMPANY_A.company_id)],
    ["失敗する", serverError],
  ])(
    "読み直しが 2 つ走り、先の読み直しが後から届いて%s時も、後の読み直しの状態を保ち、両方が届くまで操作を止め、両方の操作の完了を知らせる",
    function* ([, reply]) {
      const { app, older, newer } = yield* runningTwoReloads();
      yield* newer.answer(memberships(COMPANY_B.company_id)());
      yield* app.ui.expect(switcher).toHaveValue(COMPANY_B.company_id);
      yield* app.ui.blocked(leaveOf("事業所A"));
      yield* older.answer(reply());
      yield* app.ui.expect(switcher).toHaveValue(COMPANY_B.company_id);
      yield* app.ui.enabled(leaveOf("事業所A"));
      const added = "「新事業所」を作成し、現在の事業所に切り替えました。";
      const left = "「事業所B」から抜けました。";
      yield* app.ui.sees(exactly(added), exactly(left));
      yield* app.ui.misses(exactly(`事業所から抜けましたが、${RELOAD_FAILED}`));
    },
  );

  const LEFT_B = "「事業所B」から抜けました。";
  const LEFT_B_BUT_STALE = `事業所から抜けましたが、${RELOAD_FAILED}`;

  it("後の読み直しを待つ間に先の読み直しが失敗すると、先の操作の完了だけを知らせ、再読み込みを頼まない", function* () {
    const { app, older } = yield* runningTwoReloads();
    yield* older.answer(serverError());
    yield* app.ui.sees(exactly(LEFT_B));
    yield* app.ui.misses(exactly(LEFT_B_BUT_STALE));
  });

  it("後の読み直しに続いて先の読み直しも失敗すると、表示が古いままなので、どちらの操作でも再読み込みを頼む", function* () {
    const { app, older, newer } = yield* runningTwoReloads();
    yield* newer.answer(serverError());
    yield* older.answer(serverError());
    yield* app.ui.sees(
      exactly(`事業所を作成しましたが、${RELOAD_FAILED}`),
      exactly(LEFT_B_BUT_STALE),
    );
    yield* app.ui.misses(exactly(LEFT_B));
  });

  it("先の読み直しが後から session 切れで終わると、ログイン画面へ移る", function* () {
    const { app, older, newer } = yield* runningTwoReloads();
    yield* newer.answer(memberships(COMPANY_B.company_id)());
    yield* older.answer(refused("Unauthorized"));
    expect(app.left).toEqual([SIGN_IN]);
  });

  it("先の読み直しの後に後の読み直しが失敗すると、先の状態を出して再読み込みを頼む", function* () {
    const { app, older, newer } = yield* runningTwoReloads();
    yield* older.answer(memberships(COMPANY_B.company_id)());
    yield* newer.answer(serverError());
    yield* app.ui.expect(switcher).toHaveValue(COMPANY_B.company_id);
    yield* app.ui.sees(exactly(`事業所を作成しましたが、${RELOAD_FAILED}`));
  });

  it("切り替えの途中に別の操作の読み直しが届いても、切り替え中のままにする", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const leave = app.hold(LEAVE_B);
    yield* app.ui.click(leaveOf("事業所B"));
    yield* app.visit(SECURITY);
    app.hold(SWITCH_COMPANY);
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    yield* leave.answer(Response.json({ ok: true, account_deleted: false }));
    expect(app.api.countOf(MEMBERSHIPS)).toBe(2);
    yield* app.ui.blocked(switcher);
    yield* app.ui.sees(SPINNER);
  });

  it("抜けた事業所の行が読み直しで消えると、残った行の「抜ける」と「切替」を押せる", function* () {
    const joined = { ...COMPANY_B, company_id: "company-c", company_name: "事業所C" };
    const all = [COMPANY_B, COMPANY_A, joined];
    const api = accountWire({ [MEMBERSHIPS]: memberships(COMPANY_A.company_id, all) });
    const { ui } = yield* openAccountApp(COMPANIES, api);
    api.on(MEMBERSHIPS, memberships(COMPANY_A.company_id, [COMPANY_A, joined]));
    yield* ui.click(leaveOf("事業所B"));
    yield* ui.misses(rowOf("事業所B"));
    yield* ui.enabled(leaveOf("事業所A"), leaveOf("事業所C"), switchOf("事業所C"));
  });

  it("page を離れた後の読み直しが失敗すると、画面を移動したが表示の更新に失敗した旨を知らせる", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const leave = app.hold(LEAVE_B);
    yield* app.ui.click(leaveOf("事業所B"));
    yield* app.visit(SECURITY);
    app.api.on(MEMBERSHIPS, serverError);
    yield* leave.answer(Response.json({ ok: true, account_deleted: false }));
    yield* app.ui.sees(exactly(`画面を移動しましたが、${RELOAD_FAILED}`));
  });
});

describe("所属が残る事業所の削除の後", () => {
  it("一覧へ移って見出しに 1 回だけ focus を移し、残った事業所を出して知らせる。「戻る」と残った事業所の設定になる", function* () {
    const app = yield* deletingA(memberships(COMPANY_B.company_id, [COMPANY_B]));
    expect(app.history.entries()).toEqual([SETTINGS, COMPANIES]);
    yield* app.ui.sees(rowOf("事業所B"), exactly("「事業所A」を削除しました。"));
    yield* app.ui.misses(DELETION_DIALOG, rowOf("事業所A"));
    expect(app.titleFocuses()).toBe(1);
    yield* app.router.back;
    yield* app.ui.sees(NOT_OWNER);
    yield* app.ui.misses(DELETION_DIALOG);
  });

  it("読み直しに失敗すると、一覧へ移り、削除したが表示の更新に失敗した旨を知らせる", function* () {
    const app = yield* deletingA(serverError);
    yield* app.ui.sees(heading("所属事業所"), exactly(`事業所を削除しましたが、${RELOAD_FAILED}`));
    expect(app.api.countOf(DELETE_A)).toBe(1);
  });
});
