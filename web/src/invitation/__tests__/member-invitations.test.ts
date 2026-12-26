import { describe, expect } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  failed,
  onAccountPage,
  RELOAD_FAILED,
  SIGN_IN_REQUIRED,
  succeeded,
} from "../../account/__tests__/account-page";
import { PageOperations } from "../../account/page-operations";
import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  refused,
  responseLimitPasses,
  rowWith,
  screenOf,
  SPINNER,
  TIMED_OUT,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import { invitationOnWire } from "../../shared/__tests__/wire-rows";
import { MemberInvitations } from "../member-invitations";

const INVITATIONS = "/api/account/companies/company-a/invitations";
const LIST = `GET ${INVITATIONS}`;
const CREATE = `POST ${INVITATIONS}`;
const REVOKE_FIRST = `POST ${INVITATIONS}/invitation-1/revoke`;
const REVOKE_SECOND = `POST ${INVITATIONS}/invitation-2/revoke`;

const EMAIL = HtmlLocator.label("メールアドレス");
const ROLE = HtmlLocator.label("役割");
const INVITE = button("招待する");
const REVOKE = button(/への招待を取消$/);
const INVITE_REGION = HtmlLocator.role("region", { name: "メンバーを招待" });
const PENDING_REGION = HtmlLocator.role("region", { name: "招待中" });
const rowOf = (email: string) => rowWith(Locator.className("border-dashed"), email);
const revokeOf = (email: string) => Locator.inside(rowOf(email), REVOKE);
const wording = (text: string) => Locator.text(text, { exact: true });

const UNAVAILABLE = "招待中の一覧を取得できませんでした。";
const REQUIRED = "メールアドレスを入力してください。";
const MALFORMED = "メールアドレスの形式が正しくありません。";
const SENT = "招待を送信しました。";
const GONE = "この招待は既に受諾されたか、取り消されています";

const FIRST = invitationOnWire("invitation-1", "first@example.com");
const SECOND = invitationOnWire("invitation-2", "second@example.com", "ADMIN");

const listOf = (...invitations: ReadonlyArray<typeof FIRST>) => Response.json({ invitations });
const listed =
  (...invitations: ReadonlyArray<typeof FIRST>) =>
  () =>
    listOf(...invitations);

const createdAnswer = (reused: boolean) => Response.json({ invitation: FIRST, reused });

const REDIRECT = { service_name: "taimei", redirect_url: "https://app.taimei-code.com/x" };

type Opening = Readonly<{
  api?: Wire;
  isCompanyChanging?: boolean;
  redirectSearch?: Partial<typeof REDIRECT>;
}>;

const defaultApi = () =>
  wire({
    [LIST]: listed(FIRST, SECOND),
    [CREATE]: () => createdAnswer(false),
    [REVOKE_FIRST]: answer({ ok: true }),
    [REVOKE_SECOND]: answer({ ok: true }),
  });

const propsOf = (redirectSearch: Partial<typeof REDIRECT>) =>
  ({ companyId: "company-a", assignableRoles: ["MEMBER", "ADMIN"], redirectSearch }) as const;

const openInvitations = ({
  api = defaultApi(),
  isCompanyChanging = false,
  redirectSearch = REDIRECT,
}: Opening = {}) =>
  screenOf(
    HtmlPlay.make(
      MemberInvitations.pipe(onAccountPage(api, { isCompanyChanging })),
      propsOf(redirectSearch),
    ),
    api,
  );

const submitted = Effect.fnUntraced(function* (email: string) {
  const screen = yield* openInvitations();
  yield* screen.ui.type(EMAIL, email);
  yield* screen.ui.click(INVITE);
  return screen;
});

describe("招待の form と招待中の一覧", () => {
  it("開くと一覧を 1 回読み、招待の form と、役割と期限を添えた招待中の一覧を出す", function* () {
    const { ui, api } = yield* openInvitations();
    yield* ui.sees(INVITE_REGION, PENDING_REGION);
    yield* ui.expect(EMAIL).toHaveValue("");
    yield* ui.expect(ROLE).toHaveValue("MEMBER");
    yield* ui.misses(HtmlLocator.role("option", { name: "オーナー" }), SPINNER, ALERT);
    yield* ui.enabled(INVITE);
    yield* ui.sees(
      Locator.inside(rowOf(FIRST.email), wording("メンバー / 期限 2026/11/10 0:00:00")),
      Locator.inside(rowOf(SECOND.email), wording("管理者 / 期限 2026/11/10 0:00:00")),
    );
    expect(api.countOf(LIST)).toBe(1);
  });

  it("招待中の一覧は、読み込み中と 1 件も無い時は出さない", function* () {
    const api = defaultApi();
    const list = api.hold(LIST);
    const { ui } = yield* openInvitations({ api });
    yield* ui.misses(PENDING_REGION, ALERT);
    yield* list.answer(listOf());
    yield* ui.misses(PENDING_REGION, ALERT);
    yield* ui.sees(INVITE_REGION);
  });

  it.each([
    ["500 が返る", () => new Response(null, { status: 500 })],
    ["権限が無い", refused("Forbidden")],
    ["期限が日時として読めない", listed(FIRST, { ...SECOND, expires_at: "not-a-date" })],
  ])("一覧の取得で%sと、取得できなかった旨を出し、知らせない", function* ([, reply]) {
    const api = defaultApi();
    api.on(LIST, reply);
    const { ui, emitted } = yield* openInvitations({ api });
    yield* ui.expect(ALERT).toHaveText(UNAVAILABLE);
    yield* ui.misses(PENDING_REGION);
    expect(emitted).toEqual([]);
  });

  it("一覧の応答が時間切れになると、再読み込みの案内を添える", function* () {
    const api = defaultApi();
    api.hold(LIST);
    const { ui } = yield* openInvitations({ api });
    yield* responseLimitPasses;
    yield* ui
      .expect(ALERT)
      .toHaveText(`${UNAVAILABLE}応答が時間切れになりました。ページを再読み込みしてください。`);
  });

  it("一覧の取得で session が切れていたら、ログインを頼む", function* () {
    const api = defaultApi();
    api.on(LIST, refused("Unauthorized"));
    const { emitted } = yield* openInvitations({ api });
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });
});

describe("招待の送信", () => {
  it.each([
    ["", REQUIRED],
    ["   ", REQUIRED],
    ["mail", MALFORMED],
    ["taro@example", MALFORMED],
    ["山田@example.co.jp", MALFORMED],
    [`${"a".repeat(309)}@example.com`, MALFORMED],
  ])("メールアドレスが「%s」のままでは送らず、欄に誤りを出して focus する", function* ([
    email,
    shown,
  ]) {
    const { ui, api } = yield* submitted(email);
    yield* ui.sees(wording(shown));
    yield* ui.expect(EMAIL).toBeFocused();
    expect(api.countOf(CREATE)).toBe(0);
  });

  it("前後の空白だけを除いたメールアドレスと、選んだ役割と、戻り先の組を送る", function* () {
    const { ui, api } = yield* openInvitations();
    yield* ui.type(EMAIL, " New.Member@Example.COM ");
    yield* ui.change(ROLE, "ADMIN");
    yield* ui.click(INVITE);
    expect(api.bodyOf(CREATE)).toEqual({
      email: "New.Member@Example.COM",
      role: "ADMIN",
      redirect_target: REDIRECT,
    });
  });

  it("割り当てられない役割は選べず、欠けた戻り先の組は送らない", function* () {
    const api = defaultApi();
    const { ui } = yield* openInvitations({ api, redirectSearch: { service_name: "taimei" } });
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.change(ROLE, "OWNER");
    yield* ui.expect(ROLE).toHaveValue("MEMBER");
    yield* ui.click(INVITE);
    expect(api.bodyOf(CREATE)).toEqual({ email: "new@example.com", role: "MEMBER" });
  });

  it.each([
    [false, SENT],
    [true, "既存の招待を再送しました。"],
  ])("送れると (再送: %s)、欄を空にして一覧を取り直し、取り直してから知らせる。それまで入力と「招待する」を止める", function* ([
    reused,
    text,
  ]) {
    const { ui, api, emitted } = yield* openInvitations();
    yield* ui.click(INVITE);
    yield* ui.type(EMAIL, "new@example.com");
    const create = api.hold(CREATE);
    const reload = api.hold(LIST);
    yield* ui.click(INVITE);
    yield* ui.expect(EMAIL).toBeDisabled();
    yield* ui.blocked(ROLE, INVITE);
    yield* ui.enabled(revokeOf(FIRST.email));
    yield* create.answer(createdAnswer(reused));
    yield* ui.expect(EMAIL).toHaveValue("");
    yield* ui.blocked(INVITE);
    expect(emitted).toEqual([]);
    yield* reload.answer(listOf(FIRST));
    yield* ui.misses(rowOf(SECOND.email), wording(REQUIRED));
    yield* ui.enabled(EMAIL, ROLE, INVITE);
    expect(emitted).toEqual([succeeded(text)]);
  });

  it.each([
    [false, `招待を送信しましたが、${RELOAD_FAILED}`],
    [true, `既存の招待を再送しましたが、${RELOAD_FAILED}`],
  ])("送った後 (再送: %s) の取り直しに失敗すると、前の一覧を残して伝える", function* ([
    reused,
    text,
  ]) {
    const api = defaultApi();
    const { ui, emitted } = yield* openInvitations({ api });
    api.on(CREATE, () => createdAnswer(reused));
    api.on(LIST, () => new Response(null, { status: 500 }));
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.click(INVITE);
    yield* ui.sees(rowOf(SECOND.email));
    yield* ui.misses(ALERT);
    yield* ui.enabled(INVITE);
    expect(emitted).toEqual([failed(text)]);
  });
});

const typedInvitation = Effect.fnUntraced(function* () {
  const screen = yield* openInvitations();
  yield* screen.ui.type(EMAIL, "new@example.com");
  return screen;
});

describeOperation("招待の送信", {
  open: () => typedInvitation(),
  start: { form: Locator.tag("form"), button: INVITE },
  request: CREATE,
  failures: [
    ["RateLimited", "招待の送信回数が上限に達しました。時間をおいて再試行してください。"],
    ["Forbidden", "招待する権限がありません。"],
    ["Unexpected", "招待の送信に失敗しました。"],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, api, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      expect(api.countOf(LIST)).toBe(1);
      yield* ui.expect(EMAIL).toHaveValue("new@example.com");
      yield* ui.enabled(EMAIL, ROLE, INVITE);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("招待の取り消し", () => {
  it("取り消す招待だけに処理中の印を出して「取消」を止め、一覧を取り直してから知らせる", function* () {
    const { ui, api, emitted } = yield* openInvitations();
    const revoke = api.hold(REVOKE_SECOND);
    const reload = api.hold(LIST);
    yield* ui.click(revokeOf(SECOND.email));
    yield* ui.expect(SPINNER).toHaveCount(1);
    yield* ui.sees(Locator.inside(rowOf(SECOND.email), SPINNER));
    yield* ui.blocked(revokeOf(FIRST.email), revokeOf(SECOND.email));
    yield* ui.enabled(INVITE);
    yield* revoke.answer(Response.json({ ok: true }));
    yield* ui.blocked(revokeOf(FIRST.email));
    expect(emitted).toEqual([]);
    yield* reload.answer(listOf(FIRST));
    yield* ui.misses(rowOf(SECOND.email), SPINNER);
    yield* ui.enabled(revokeOf(FIRST.email));
    expect(emitted).toEqual([succeeded("招待を取り消しました。")]);
  });

  it("もう招待中でない招待は、取り直した一覧から消えてから、済んでいることを伝える", function* () {
    const api = defaultApi();
    const { ui, emitted } = yield* openInvitations({ api });
    api.on(REVOKE_FIRST, refused("NotFoundOrNotPending"));
    const reload = api.hold(LIST);
    yield* ui.click(revokeOf(FIRST.email));
    expect(emitted).toEqual([]);
    yield* reload.answer(listOf(SECOND));
    yield* ui.misses(rowOf(FIRST.email), SPINNER);
    yield* ui.enabled(revokeOf(SECOND.email));
    expect(emitted).toEqual([failed(`${GONE}。`)]);
  });

  it.each([
    ["取り消せた時", answer({ ok: true }), `招待を取り消しましたが、${RELOAD_FAILED}`],
    ["もう招待中でない時", refused("NotFoundOrNotPending"), `${GONE}が、${RELOAD_FAILED}`],
  ])("%sの取り直しに失敗すると、前の一覧を残して伝える", function* ([, reply, text]) {
    const api = defaultApi();
    const { ui, emitted } = yield* openInvitations({ api });
    api.on(REVOKE_FIRST, reply);
    api.on(LIST, () => new Response(null, { status: 500 }));
    yield* ui.click(revokeOf(FIRST.email));
    yield* ui.sees(rowOf(FIRST.email));
    yield* ui.enabled(revokeOf(FIRST.email));
    expect(emitted).toEqual([failed(text)]);
  });

  it("取り直しで session が切れていたら、知らせずにログインを頼む", function* () {
    const api = defaultApi();
    const { ui, emitted } = yield* openInvitations({ api });
    api.on(LIST, refused("Unauthorized"));
    yield* ui.click(revokeOf(FIRST.email));
    expect(emitted).toEqual([SIGN_IN_REQUIRED]);
  });
});

describeOperation("招待の取り消し", {
  open: () => {
    const api = defaultApi();
    api.on(LIST, listed(FIRST));
    return openInvitations({ api });
  },
  start: { button: REVOKE },
  request: REVOKE_FIRST,
  failures: [
    ["Forbidden", "招待を取り消す権限がありません。"],
    ["Unexpected", "招待の取り消しに失敗しました。"],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, api, emitted }, text) =>
    Effect.gen(function* () {
      expect(emitted).toEqual([failed(text)]);
      expect(api.countOf(LIST)).toBe(1);
      yield* ui.enabled(REVOKE);
      yield* ui.misses(SPINNER);
    }),
  signInRequired: SIGN_IN_REQUIRED,
});

describe("送信と取り消しが重なる", () => {
  const sentThenRevoked = Effect.fnUntraced(function* () {
    const api = defaultApi();
    const screen = yield* openInvitations({ api });
    const olderReload = api.hold(LIST);
    yield* screen.ui.type(EMAIL, "new@example.com");
    yield* screen.ui.click(INVITE);
    const newerReload = api.hold(LIST);
    yield* screen.ui.click(revokeOf(SECOND.email));
    yield* newerReload.answer(listOf(FIRST));
    return { ...screen, olderReload };
  });

  it.each([
    ["届く", listOf(FIRST, SECOND)],
    ["失敗する", new Response(null, { status: 500 })],
  ])("古い取り直しが後から%sと、新しい一覧を保ったまま、送れたことを知らせる", function* ([
    ,
    reply,
  ]) {
    const { ui, emitted, olderReload } = yield* sentThenRevoked();
    yield* ui.blocked(INVITE);
    yield* olderReload.answer(reply);
    yield* ui.misses(rowOf(SECOND.email), ALERT);
    yield* ui.enabled(INVITE);
    expect(emitted).toEqual([succeeded("招待を取り消しました。"), succeeded(SENT)]);
  });

  it("送った後に届いた初回の一覧も出し、取り直しが失敗してもその一覧を残す", function* () {
    const api = defaultApi();
    const initial = api.hold(LIST);
    const { ui, emitted } = yield* openInvitations({ api });
    const reload = api.hold(LIST);
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.click(INVITE);
    yield* initial.answer(listOf(FIRST));
    yield* ui.sees(rowOf(FIRST.email));
    yield* reload.answer(new Response(null, { status: 500 }));
    yield* ui.sees(rowOf(FIRST.email));
    yield* ui.misses(ALERT);
    expect(emitted).toEqual([failed(`招待を送信しましたが、${RELOAD_FAILED}`)]);
  });

  it("一覧がまだ無いまま取り直しが失敗すると、取得できなかった旨を出し、古い初回の失敗は重ねて知らせない", function* () {
    const api = defaultApi();
    const initial = api.hold(LIST);
    const { ui, emitted } = yield* openInvitations({ api });
    const reload = api.hold(LIST);
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.click(INVITE);
    yield* initial.answer(new Response(null, { status: 500 }));
    yield* ui.misses(ALERT);
    yield* reload.answer(new Response(null, { status: 500 }));
    yield* ui.expect(ALERT).toHaveText(UNAVAILABLE);
    expect(emitted).toEqual([failed(`招待を送信しましたが、${RELOAD_FAILED}`)]);
  });
});

const Watcher = Html.component({
  name: "OperatingWatcher",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  reads: { operations: { provider: PageOperations } },
}).make({
  init: () => null,
  update: {},
  view: (h) => h.p.attr("data-operating", String(h.reads.operations.isPageOperating)),
});

const WatchedInvitations = Html.component({
  name: "WatchedInvitations",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ Ignored: {} }),
}).make({
  init: () => null,
  update: { Ignored: ($) => $.model },
  view: (h) =>
    h.div.children(
      MemberInvitations(h, {
        key: "invitations",
        props: propsOf(REDIRECT),
        onEmit: {
          Notified: () => ({ _tag: "Ignored" }) as const,
          RequiredSignIn: () => ({ _tag: "Ignored" }) as const,
        },
      }),
      Watcher(h, { key: "watcher" }),
    ),
});

describe("page への操作中の知らせと、事業所の切り替え", () => {
  it.each([
    ["招待の送信", CREATE, [INVITE]],
    ["招待の取り消し", REVOKE_FIRST, [revokeOf(FIRST.email)]],
  ])("%sの間は、page を操作中にする", function* ([, request, [target]]) {
    const api = defaultApi();
    api.hold(request);
    const play = HtmlPlay.make(WatchedInvitations.pipe(onAccountPage(api)), {});
    const { ui } = yield* screenOf(play, api);
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.expect(Locator.attr("data-operating", "false")).toExist();
    yield* ui.click(target ?? INVITE);
    yield* ui.expect(Locator.attr("data-operating", "true")).toExist();
  });

  it("事業所の切り替えの途中は、「招待する」と「取消」を止め、Enter で送信しても送らず、入力の誤りは示す", function* () {
    const { ui, api } = yield* openInvitations({ isCompanyChanging: true });
    yield* ui.blocked(INVITE, revokeOf(FIRST.email));
    yield* ui.enabled(EMAIL);
    yield* ui.type(EMAIL, "new@example.com");
    yield* ui.submit(EMAIL);
    yield* ui.type(EMAIL, "new");
    yield* ui.submit(EMAIL);
    yield* ui.sees(wording(MALFORMED));
    expect(api.countOf(CREATE)).toBe(0);
  });
});
