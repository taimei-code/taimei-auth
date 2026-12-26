import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import type { Role } from "@core/membership/policy";

import {
  currentAs,
  failed,
  membershipOf,
  onAccountPage,
  RELOAD_FAILED,
  SIGN_IN_REQUIRED,
  succeeded,
} from "../../account/__tests__/account-page";
import { CompanyMemberships } from "../../account/current-company";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  networkDown,
  refused,
  type Reply,
  responseLimitPasses,
  rowWith,
  type Screen,
  screenOf,
  SELF,
  SPINNER,
  TIMED_OUT,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import { invitationOnWire, memberOnWire } from "../../shared/__tests__/wire-rows";
import { Members } from "../pages/Members";

const COMPANY = "/api/account/companies/company-a";
const SESSION = "GET /api/auth/get-session";
const LIST = `GET ${COMPANY}/members`;
const INVITATIONS = `GET ${COMPANY}/invitations`;
const INVITE = `POST ${COMPANY}/invitations`;
const CHANGE_ROLE = `POST ${COMPANY}/members/user-mate/role`;
const REMOVE = `POST ${COMPANY}/members/user-mate/remove`;

const members = (role: Role, mateRole: Role | "GONE" = "MEMBER") => ({
  members: [
    memberOnWire(SELF.id, "自分", role),
    memberOnWire("user-owner", "オーナー", "OWNER"),
    ...(mateRole === "GONE" ? [] : [memberOnWire("user-mate", "仲間", mateRole)]),
  ],
});

type Opening = Readonly<{
  role?: Role;
  state?: CompanyMemberships;
  api?: Wire;
}>;

const openMembers = ({
  role = "ADMIN",
  state = currentAs(role),
  api = wire({
    [LIST]: answer(members(role)),
    [INVITATIONS]: answer({ invitations: [] }),
    [CHANGE_ROLE]: answer({ ok: true }),
    [REMOVE]: answer({ ok: true, account_deleted: false }),
  }),
}: Opening = {}) =>
  screenOf(
    HtmlPlay.make(Members.pipe(onAccountPage(api)), {
      companyMemberships: state,
      search: {},
    }),
    api,
  );

const rowOf = (id: string) => rowWith(HtmlLocator.role("listitem"), `${id}@example.com`);
const HEADING = HtmlLocator.role("heading", { name: "メンバー" });
const LIST_REGION = HtmlLocator.role("region", { name: "メンバー一覧" });
const INVITE_REGION = HtmlLocator.role("region", { name: "メンバーを招待" });
const MATE_ROLE = HtmlLocator.label("user-mate@example.com の役割");
const REMOVE_MATE = button(/を削除$/);
const DIALOG = HtmlLocator.role("dialog", { name: "メンバーの削除" });

const GONE = "このメンバーは既に事業所から外れています";

const confirmingRemoval = Effect.fnUntraced(function* (
  replyToRemove: Reply = answer({ ok: true, account_deleted: false }),
) {
  const opened = yield* openMembers();
  opened.api.on(REMOVE, replyToRemove);
  yield* opened.ui.click(REMOVE_MATE);
  return opened;
});

describe("メンバーの画面を開く", () => {
  it("読み込み中は見出しと読み込み中の印だけを出し、届くと一覧を出す", function* () {
    const api = wire({ [INVITATIONS]: answer({ invitations: [] }) });
    const list = api.hold(LIST);
    const { ui } = yield* openMembers({ api });
    yield* ui.sees(HEADING, HtmlLocator.role("status"));
    yield* ui.misses(LIST_REGION);
    yield* list.answer(Response.json(members("ADMIN")));
    yield* ui.misses(HtmlLocator.role("status"));
    yield* ui.sees(LIST_REGION, Locator.text("事業所のメンバー一覧と招待"));
  });

  it("ADMIN には、OWNER と自分の行に役割の名前だけを、MEMBER の行に操作を、一覧の下に招待の form を出す", function* () {
    const { ui, api } = yield* openMembers();
    yield* ui.sees(Locator.inside(rowOf(SELF.id), Locator.text("(自分)")), INVITE_REGION);
    yield* ui.expect(rowOf(SELF.id)).toHaveText(/管理者$/);
    yield* ui.expect(rowOf("user-owner")).toHaveText(/オーナー$/);
    yield* ui.expect(MATE_ROLE).toHaveValue("MEMBER");
    yield* ui.expect(REMOVE_MATE).toHaveCount(1);
    yield* ui.misses(HtmlLocator.role("option", { name: "オーナー" }), SPINNER);
    expect(api.countOf(INVITATIONS)).toBe(1);
  });

  it("MEMBER には操作と招待の form を出さず、招待中の一覧も読まない", function* () {
    const { ui, api } = yield* openMembers({ role: "MEMBER" });
    yield* ui.sees(rowOf("user-mate"));
    yield* ui.misses(HtmlLocator.role("combobox"), REMOVE_MATE, INVITE_REGION);
    expect(api.countOf(INVITATIONS)).toBe(0);
  });

  it("利用者の id を読めなかった時は、どの行が自分か分からないので操作を出さない", function* () {
    const api = wire({ [LIST]: answer(members("OWNER")), [SESSION]: networkDown });
    const { ui } = yield* openMembers({ role: "OWNER", api });
    yield* ui.sees(rowOf("user-mate"));
    yield* ui.misses(MATE_ROLE, REMOVE_MATE, Locator.text("(自分)"));
  });

  it("一覧を取得できないと、その旨を一覧の場所に出し、通知はしない", function* () {
    const { ui, emitted } = yield* openMembers({ api: wire({ [LIST]: networkDown }) });
    yield* ui
      .expect(Locator.inside(LIST_REGION, ALERT))
      .toHaveText("メンバーの一覧を取得できませんでした。");
    yield* ui.misses(HtmlLocator.role("listitem"));
    expect(emitted).toEqual([]);
  });

  it("一覧の応答が時間切れになると、再読み込みの案内を添える", function* () {
    const api = wire({});
    api.hold(LIST);
    const { ui } = yield* openMembers({ api });
    yield* responseLimitPasses;
    yield* ui
      .expect(Locator.inside(LIST_REGION, ALERT))
      .toHaveText(
        "メンバーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
      );
  });

  it("session が切れていたら、ログインを頼む", function* () {
    const api = wire({ [LIST]: refused("Unauthorized") });
    const { emitted } = yield* openMembers({ role: "MEMBER", api });
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });

  it.each([
    ["事業所が見つかりません。", CompanyMemberships.NoCompany()],
    [
      "事業所を選択してください",
      CompanyMemberships.Unselected({ memberships: [membershipOf("OWNER")] }),
    ],
    [
      "事業所の情報を取得できませんでした。",
      CompanyMemberships.Unavailable({ failure: "Unexpected" }),
    ],
    [
      "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
      CompanyMemberships.Unavailable({ failure: "TimedOut" }),
    ],
  ])("現在の事業所が無いと見出しと「%s」だけを出し、何も読まない", function* ([shown, state]) {
    const { ui, api } = yield* openMembers({ state });
    yield* ui.sees(HEADING, Locator.text(shown));
    yield* ui.misses(LIST_REGION, INVITE_REGION);
    expect(api.countOf(LIST)).toBe(0);
  });
});

describe("役割の変更", () => {
  it("変更が済むと一覧を取り直し、新しい役割を出してから知らせる。それまで行に処理中の印を出し、操作を止める", function* () {
    const { ui, api, emitted } = yield* openMembers();
    const change = api.hold(CHANGE_ROLE);
    const reload = api.hold(LIST);
    yield* ui.change(MATE_ROLE, "ADMIN");
    yield* ui.expect(SPINNER).toHaveCount(1);
    yield* ui.sees(Locator.inside(rowOf("user-mate"), SPINNER));
    yield* ui.expect(MATE_ROLE).toHaveValue("MEMBER");
    yield* ui.blocked(MATE_ROLE, REMOVE_MATE);
    expect(api.bodyOf(CHANGE_ROLE)).toEqual({ role: "ADMIN" });
    yield* change.answer(Response.json({ ok: true }));
    yield* ui.blocked(MATE_ROLE);
    expect(emitted).toEqual([]);
    yield* reload.answer(Response.json(members("ADMIN", "ADMIN")));
    yield* ui.expect(MATE_ROLE).toHaveValue("ADMIN");
    yield* ui.enabled(MATE_ROLE, REMOVE_MATE);
    yield* ui.misses(SPINNER);
    expect(emitted).toEqual([succeeded("仲間 の役割を管理者に変更しました。")]);
  });

  it.each([
    ["今と同じ役割", "MEMBER"],
    ["割り当てられない役割", "OWNER"],
  ])("%sを選んでも、変更を送らない", function* ([, role]) {
    const { ui, api } = yield* openMembers();
    yield* ui.change(MATE_ROLE, role);
    yield* ui.enabled(MATE_ROLE);
    expect(api.countOf(CHANGE_ROLE)).toBe(0);
  });

  it("相手が既に外れていたら、取り直した一覧から行が消えてから伝え、focus を見出しへ移す", function* () {
    const { ui, api, emitted } = yield* openMembers();
    api.on(CHANGE_ROLE, refused("NotFound"));
    const reload = api.hold(LIST);
    yield* ui.change(MATE_ROLE, "ADMIN");
    yield* ui.blocked(MATE_ROLE, REMOVE_MATE);
    expect(emitted).toEqual([]);
    yield* reload.answer(Response.json(members("ADMIN", "GONE")));
    yield* ui.misses(MATE_ROLE);
    yield* ui.expect(HEADING).toBeFocused();
    expect(emitted).toEqual([failed(`${GONE}。`)]);
  });

  it.each([
    ["変更できた時", answer({ ok: true }), `役割を変更しましたが、${RELOAD_FAILED}`],
    ["相手が外れていた時", refused("NotFound"), `${GONE}が、${RELOAD_FAILED}`],
  ])("%sの取り直しに失敗すると、前の行を残し、focus を動かさずに伝える", function* ([
    ,
    reply,
    text,
  ]) {
    const { ui, api, emitted } = yield* openMembers();
    api.on(CHANGE_ROLE, reply);
    api.on(LIST, networkDown);
    yield* ui.change(MATE_ROLE, "ADMIN");
    yield* ui.enabled(MATE_ROLE);
    yield* ui.expect(HEADING).toBeFocused(false);
    expect(emitted).toEqual([failed(text)]);
  });
});

describeOperation("役割の変更", {
  open: () => openMembers(),
  start: { select: MATE_ROLE, value: "ADMIN" },
  request: CHANGE_ROLE,
  failures: [
    ["LastOwner", "最後のオーナーを降格することはできません。"],
    ["Forbidden", "この役割変更を行う権限がありません。"],
    ["Unexpected", "役割の変更に失敗しました。"],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, api, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      expect(api.countOf(LIST)).toBe(1);
      yield* ui.expect(MATE_ROLE).toHaveValue("MEMBER");
      yield* ui.enabled(MATE_ROLE, REMOVE_MATE);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("メンバーの削除", () => {
  it("確かめる dialog に、外す人の名前とアカウントごと消える場合があることを書き、キャンセルすると送らずに閉じる", function* () {
    const { ui, api } = yield* confirmingRemoval();
    yield* ui.sees(
      DIALOG,
      Locator.text(
        "仲間 をこの事業所から削除します。このメンバーが他の事業所に所属していない場合、アカウントごと削除されます。",
      ),
    );
    yield* ui.enabled(button("キャンセル"), button("削除する"));
    yield* ui.click(button("キャンセル"));
    yield* ui.misses(DIALOG);
    expect(api.countOf(REMOVE)).toBe(0);
  });

  it.each([
    [false, "メンバーを削除しました。"],
    [true, "メンバーを削除しました。他に所属が無いためアカウントも削除されました。"],
  ])("削除できると (アカウントも消えた: %s)、取り直した一覧から行が消えてから dialog を閉じて知らせ、focus を見出しへ移す", function* ([
    accountDeleted,
    text,
  ]) {
    const { ui, api, emitted } = yield* confirmingRemoval();
    const removal = api.hold(REMOVE);
    const reload = api.hold(LIST);
    yield* ui.clickTwiceAtOnce(button("削除する"));
    yield* ui.blocked(button("キャンセル"), button("削除する"), MATE_ROLE);
    yield* ui.sees(Locator.inside(rowOf("user-mate"), SPINNER));
    yield* removal.answer(Response.json({ ok: true, account_deleted: accountDeleted }));
    yield* ui.sees(DIALOG);
    expect(emitted).toEqual([]);
    yield* reload.answer(Response.json(members("ADMIN", "GONE")));
    yield* ui.misses(DIALOG, rowOf("user-mate"));
    yield* ui.finishClosingDialog;
    yield* ui.expect(HEADING).toBeFocused();
    expect(api.countOf(REMOVE)).toBe(1);
    expect(emitted).toEqual([succeeded(text)]);
  });

  it("相手が既に外れていたら、一覧を取り直してから伝える", function* () {
    const { ui, api, emitted } = yield* confirmingRemoval(refused("NotFound"));
    api.on(LIST, answer(members("ADMIN", "GONE")));
    yield* ui.click(button("削除する"));
    yield* ui.misses(DIALOG, rowOf("user-mate"));
    yield* ui.finishClosingDialog;
    yield* ui.expect(HEADING).toBeFocused();
    expect(emitted).toEqual([failed(`${GONE}。`)]);
  });

  it.each([
    [
      "削除できた時",
      answer({ ok: true, account_deleted: false }),
      `メンバーを削除しましたが、${RELOAD_FAILED}`,
    ],
    [
      "アカウントも消えた時",
      answer({ ok: true, account_deleted: true }),
      `メンバーとアカウントを削除しましたが、${RELOAD_FAILED}`,
    ],
    ["相手が外れていた時", refused("NotFound"), `${GONE}が、${RELOAD_FAILED}`],
  ])("%sの取り直しに失敗すると、前の行を残して dialog を閉じ、その旨を伝える", function* ([
    ,
    reply,
    text,
  ]) {
    const { ui, api, emitted } = yield* confirmingRemoval(reply);
    api.on(LIST, networkDown);
    yield* ui.click(button("削除する"));
    yield* ui.misses(DIALOG);
    yield* ui.sees(rowOf("user-mate"));
    expect(emitted).toEqual([failed(text)]);
  });
});

describeOperation("メンバーの削除", {
  open: () => confirmingRemoval(),
  start: { button: button("削除する") },
  request: REMOVE,
  failures: [
    ["LastOwner", "最後のオーナーは削除できません。"],
    ["Forbidden", "メンバーの削除に失敗しました。"],
    ["Unexpected", "メンバーの削除に失敗しました。"],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, api, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      expect(api.countOf(LIST)).toBe(1);
      yield* ui.misses(DIALOG);
      yield* ui.finishClosingDialog;
      yield* ui.expect(HEADING).toBeFocused(false);
      yield* ui.click(REMOVE_MATE);
      yield* ui.sees(DIALOG);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("変更の後の取り直し", () => {
  it.each([
    ["役割の変更", openMembers, ({ ui }: Screen) => ui.change(MATE_ROLE, "ADMIN")],
    ["メンバーの削除", confirmingRemoval, ({ ui }: Screen) => ui.click(button("削除する"))],
  ] as const)("%sの後の取り直しで session が切れていたら、知らせずにログインを頼む", function* ([
    ,
    open,
    start,
  ]) {
    const opened = yield* open();
    opened.api.on(LIST, refused("Unauthorized"));
    yield* start(opened);
    expect(opened.emitted).toEqual([SIGN_IN_REQUIRED]);
  });
});

describe("招待の部品からの知らせ", () => {
  it.each([
    [
      "招待を送った時の通知",
      answer({ invitation: invitationOnWire("invitation-1", "new@example.com"), reused: false }),
      succeeded("招待を送信しました。"),
    ],
    ["session 切れ", refused("Unauthorized"), SIGN_IN_REQUIRED],
  ])("%sを、そのまま application に伝える", function* ([, reply, event]) {
    const { ui, api, emitted } = yield* openMembers();
    api.on(INVITE, reply);
    yield* ui.type(HtmlLocator.label("メールアドレス"), "new@example.com");
    yield* ui.click(button("招待する"));
    expect(emitted).toEqual([event]);
  });
});
