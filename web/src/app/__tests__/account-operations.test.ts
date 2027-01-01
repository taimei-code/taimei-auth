import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { Locator, type TestHost } from "effect/ui/testing";

import { button, it, refused, SELF } from "../../shared/__tests__/screen";
import {
  type AccountApp,
  accountWire,
  ADD_COMPANY,
  ADDED_COMPANY,
  CHANGE_ROLE,
  COMPANIES,
  COMPANY_A,
  COMPANY_B,
  companyName,
  CREATED_INVITATION,
  DELETE_A,
  DELETE_ACCOUNT,
  DELETION_DIALOG,
  dialog,
  email,
  exactly,
  INVITE,
  LEAVE_A,
  LEAVE_B,
  leaveOf,
  mateRole,
  MEMBERS,
  MEMBERS_A,
  MEMBERSHIPS,
  memberships,
  MFA_STATUS,
  openAccountApp,
  REMOVE_MATE,
  REVOKE,
  SECURITY,
  SESSION,
  SESSIONS,
  SETTINGS,
  SWITCH_COMPANY,
  switcher,
  switchOf,
  TRANSFER_A,
  UPDATE_A,
  UPDATE_USER,
  UPDATED_A,
} from "./account-app";

type Operation = Readonly<{
  path: string;
  request: string;
  ready: (app: AccountApp) => Effect.Effect<unknown, unknown, TestHost.TestHost>;
  control: Locator.Locator;
  value?: string;
  body: unknown;
  done: string;
  reloads: boolean;
  closes?: "onSuccess" | "always";
}>;

const nothing = () => Effect.void;

const OPERATIONS: ReadonlyArray<readonly [string, Operation]> = [
  [
    "事業所の追加",
    {
      path: COMPANIES,
      request: ADD_COMPANY,
      ready: ({ ui }) =>
        Effect.andThen(ui.click(button("事業所を追加")), ui.type(companyName, "新事業所")),
      control: button("作成する"),
      body: ADDED_COMPANY,
      done: "「新事業所」を作成し、現在の事業所に切り替えました。",
      reloads: true,
      closes: "onSuccess",
    },
  ],
  [
    "事業所から抜ける操作",
    {
      path: COMPANIES,
      request: LEAVE_B,
      ready: nothing,
      control: leaveOf("事業所B"),
      body: { ok: true, account_deleted: false },
      done: "「事業所B」から抜けました。",
      reloads: true,
    },
  ],
  [
    "オーナーの委譲",
    {
      path: COMPANIES,
      request: TRANSFER_A,
      ready: ({ ui, api }) => {
        api.on(LEAVE_A, refused("LastOwner"));
        return Effect.andThen(ui.click(leaveOf("事業所A")), ui.click(button(/のオーナーを委譲$/)));
      },
      control: button(/ に委譲$/),
      body: { ok: true },
      done: "仲間 (user-mate@example.com) にオーナーを委譲しました。",
      reloads: true,
      closes: "onSuccess",
    },
  ],
  [
    "事業所設定の保存",
    {
      path: SETTINGS,
      request: UPDATE_A,
      ready: nothing,
      control: button("保存"),
      body: UPDATED_A,
      done: "事業所情報を更新しました。",
      reloads: true,
    },
  ],
  [
    "事業所の削除",
    {
      path: SETTINGS,
      request: DELETE_A,
      ready: ({ ui }) => ui.click(button("削除する")),
      control: Locator.inside(DELETION_DIALOG, button("削除する")),
      body: { ok: true, account_deleted: false },
      done: "「事業所A」を削除しました。",
      reloads: true,
      closes: "always",
    },
  ],
  [
    "役割の変更",
    {
      path: MEMBERS,
      request: CHANGE_ROLE,
      ready: nothing,
      control: mateRole,
      value: "ADMIN",
      body: { ok: true },
      done: "仲間 (user-mate@example.com) の役割を管理者に変更しました。",
      reloads: false,
    },
  ],
  [
    "メンバーの削除",
    {
      path: MEMBERS,
      request: REMOVE_MATE,
      ready: ({ ui }) => ui.click(button(/を削除$/)),
      control: Locator.inside(dialog("メンバーの削除"), button("削除する")),
      body: { ok: true, account_deleted: true },
      done: "メンバーを削除しました。他に所属が無いためアカウントも削除されました。",
      reloads: false,
      closes: "always",
    },
  ],
  [
    "招待の送信",
    {
      path: MEMBERS,
      request: INVITE,
      ready: ({ ui }) => ui.type(email, "new@example.com"),
      control: button("招待する"),
      body: CREATED_INVITATION,
      done: "招待を送信しました。",
      reloads: false,
    },
  ],
  [
    "招待の取り消し",
    {
      path: MEMBERS,
      request: REVOKE,
      ready: nothing,
      control: button(/への招待を取消$/),
      body: { ok: true },
      done: "招待を取り消しました。",
      reloads: false,
    },
  ],
];

const RELOADING = OPERATIONS.filter(([, operation]) => operation.reloads);

const press = ({ ui }: AccountApp, { control, value }: Operation) =>
  value === undefined ? ui.click(control) : ui.change(control, value);

const pressBlocked = ({ ui }: AccountApp, { control, value }: Operation) =>
  value === undefined ? ui.clickTwiceAtOnce(control) : ui.change(control, value);

const openReady = Effect.fnUntraced(function* (operation: Operation) {
  const app = yield* openAccountApp(operation.path);
  yield* operation.ready(app);
  return app;
});

const reloadsOf = ({ api }: AccountApp) => api.countOf(MEMBERSHIPS) - 1;

const sendThenLeave = Effect.fnUntraced(function* (operation: Operation) {
  const app = yield* openReady(operation);
  const sent = app.hold(operation.request);
  yield* press(app, operation);
  yield* app.visit(SECURITY);
  return { app, sent };
});

describe("事業所を変える操作と、枠の事業所の欄", () => {
  it.each(OPERATIONS)(
    "%sの送信中は欄を止めて切り替えを送らず、失敗して済むと送る",
    function* ([, operation]) {
      const app = yield* openReady(operation);
      const sent = app.hold(operation.request);
      const chooseB = app.ui.change(switcher, COMPANY_B.company_id);
      yield* app.ui.enabled(switcher);
      yield* press(app, operation);
      yield* app.ui.blocked(switcher);
      if (operation.path === COMPANIES) {
        yield* app.ui.blocked(switchOf("事業所B"));
      }
      yield* chooseB;
      yield* sent.answer(new Response(null, { status: 500 }));
      if (operation.closes === "always") {
        yield* chooseB;
        yield* app.ui.blocked(switcher);
        yield* app.ui.finishClosingDialog;
      }
      expect(app.api.countOf(SWITCH_COMPANY)).toBe(0);
      yield* app.ui.enabled(switcher);
      yield* chooseB;
      expect(app.api.countOf(SWITCH_COMPANY)).toBe(1);
    },
  );

  it.each(OPERATIONS)(
    "切り替えと読み直しの途中は%sを始められず、済むと始められる",
    function* ([, operation]) {
      const app = yield* openReady(operation);
      app.hold(operation.request);
      const switching = app.hold(SWITCH_COMPANY);
      const reload = app.hold(MEMBERSHIPS);
      yield* app.ui.change(switcher, COMPANY_B.company_id);
      yield* app.ui.blocked(operation.control);
      yield* pressBlocked(app, operation);
      yield* switching.answer(Response.json({ ok: true, company_id: COMPANY_B.company_id }));
      yield* app.ui.blocked(operation.control);
      yield* pressBlocked(app, operation);
      expect(app.api.countOf(operation.request)).toBe(0);
      yield* reload.answer(memberships(COMPANY_A.company_id)());
      yield* app.ui.enabled(operation.control);
      yield* press(app, operation);
      expect(app.api.countOf(operation.request)).toBe(1);
    },
  );
});

describe("事業所を変える操作の応答の後", () => {
  it.each(OPERATIONS)(
    "%sが成功すると完了を知らせ、事業所が変わる操作は状態を 1 回読み直す",
    function* ([, operation]) {
      const app = yield* openReady(operation);
      const sent = app.hold(operation.request);
      yield* press(app, operation);
      yield* app.ui.change(switcher, COMPANY_B.company_id);
      yield* sent.answer(Response.json(operation.body));
      yield* app.ui.sees(exactly(operation.done));
      expect([
        app.api.countOf(SWITCH_COMPANY),
        reloadsOf(app),
        app.left,
        app.history.loaded(),
      ]).toEqual([0, operation.reloads ? 1 : 0, [], []]);
      if (operation.closes === undefined) {
        yield* app.ui.enabled(switcher);
      }
    },
  );

  it.each(OPERATIONS)(
    "%sの送信中に別の画面へ移ると、その画面は、済むのを待ってから状態を取得する",
    function* ([, operation]) {
      const { app, sent } = yield* sendThenLeave(operation);
      expect(app.api.countOf(MFA_STATUS)).toBe(0);
      yield* sent.answer(Response.json(operation.body));
      expect(app.api.countOf(MFA_STATUS)).toBe(1);
    },
  );

  it.each(OPERATIONS)(
    "%sの成功が page を離れた後に届くと知らせず、事業所が変わる操作は 1 回だけ読み直す",
    function* ([, operation]) {
      const { app, sent } = yield* sendThenLeave(operation);
      yield* sent.answer(Response.json(operation.body));
      yield* app.ui.misses(exactly(operation.done));
      expect(reloadsOf(app)).toBe(operation.reloads ? 1 : 0);
      expect(app.left).toEqual([]);
    },
  );

  it.each(RELOADING)(
    "%sの失敗が page を離れた後に届いても、読み直さない",
    function* ([, operation]) {
      const { app, sent } = yield* sendThenLeave(operation);
      yield* sent.answer(new Response(null, { status: 500 }));
      expect(reloadsOf(app)).toBe(0);
    },
  );

  it.each(OPERATIONS)(
    "%sで session が切れていたら、ログイン画面へ移り、操作はもう一度送れる状態に戻らない",
    function* ([, operation]) {
      const app = yield* openReady(operation);
      app.api.on(operation.request, refused("Unauthorized"));
      yield* press(app, operation);
      expect(app.left).toEqual([{ _tag: "LeaveToSignIn" }]);
      yield* pressBlocked(app, operation);
      expect(app.api.countOf(operation.request)).toBe(1);
    },
  );

  it.each(RELOADING)(
    "%sの session 切れが page を離れた後に届いても、ログイン画面へ 1 回だけ移る (ほかの操作は、page を離れると要求を取りやめるので届かない)",
    function* ([, operation]) {
      const { app, sent } = yield* sendThenLeave(operation);
      yield* sent.answer(refused("Unauthorized"));
      expect(app.left).toEqual([{ _tag: "LeaveToSignIn" }]);
    },
  );

  it("外した相手のアカウントが残る時も、document を離れず読み直さない", function* () {
    const app = yield* openAccountApp(MEMBERS);
    yield* app.ui.click(button(/を削除$/));
    yield* app.ui.click(Locator.inside(dialog("メンバーの削除"), button("削除する")));
    yield* app.ui.sees(exactly("メンバーを削除しました。"));
    expect([app.left, reloadsOf(app)]).toEqual([[], 0]);
  });

  it("抜けると追加を続けて送ってから page を離れ、抜けるの成功の後に追加が失敗しても、読み直しは 1 回", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const leave = app.hold(LEAVE_B);
    const add = app.hold(ADD_COMPANY);
    yield* app.ui.click(leaveOf("事業所B"));
    yield* app.ui.click(button("事業所を追加"));
    yield* app.ui.type(companyName, "新事業所");
    yield* app.ui.click(button("作成する"));
    yield* app.visit(SECURITY);
    yield* leave.answer(Response.json({ ok: true, account_deleted: false }));
    yield* add.answer(new Response(null, { status: 500 }));
    expect(reloadsOf(app)).toBe(1);
  });

  it("自分の user id の読み取りが page を離れた後に届いても、読み直さない", function* () {
    const api = accountWire();
    const session = api.hold(SESSION);
    const app = yield* openAccountApp(COMPANIES, api);
    yield* app.visit(SECURITY);
    yield* session.answer(
      Response.json({ session: { id: "session-1", token: "session-token" }, user: SELF }),
    );
    expect(reloadsOf(app)).toBe(0);
  });
});

describe("2 つの client をまたいで、取得が変更を待つ", () => {
  it("名前の保存の送信中に開いたメンバーの画面は、保存が済むのを待ってから一覧を取得する", function* () {
    const app = yield* openAccountApp("/account");
    const saving = app.hold(UPDATE_USER);
    yield* app.ui.click(button("保存"));
    yield* app.visit(MEMBERS);
    expect(app.api.countOf(MEMBERS_A)).toBe(0);
    yield* saving.answer(Response.json({ status: true }));
    expect(app.api.countOf(MEMBERS_A)).toBe(1);
  });

  it("役割の変更の送信中に開いたセッションの画面は、変更が済むのを待ってから一覧を取得する", function* () {
    const app = yield* openAccountApp(MEMBERS);
    const changing = app.hold(CHANGE_ROLE);
    yield* app.ui.change(mateRole, "ADMIN");
    yield* app.visit("/account/sessions");
    expect(app.api.countOf(SESSIONS)).toBe(0);
    yield* changing.answer(Response.json({ ok: true }));
    expect(app.api.countOf(SESSIONS)).toBe(1);
  });
});

describe("page の間で排他しない操作", () => {
  it.each([
    ["招待の送信中に、取り消し", INVITE, "招待する", REVOKE, /への招待を取消$/],
    ["招待の取り消し中に、送信", REVOKE, /への招待を取消$/, INVITE, "招待する"],
  ])("%sも送れる", function* ([, first, firstName, second, secondName]) {
    const app = yield* openAccountApp(MEMBERS);
    app.hold(first);
    app.hold(second);
    yield* app.ui.type(email, "new@example.com");
    yield* app.ui.click(button(firstName));
    yield* app.ui.click(button(secondName));
    expect(app.api.countOf(second)).toBe(1);
  });

  it("事業所の切り替えの途中でも、プロフィールは保存できる", function* () {
    const app = yield* openAccountApp("/account");
    app.hold(SWITCH_COMPANY);
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    yield* app.ui.click(button("保存"));
    yield* app.ui.sees(exactly("保存しました。"));
    yield* app.ui.blocked(switcher);
  });
});

const DELETIONS: ReadonlyArray<readonly [string, Operation]> = [
  [
    "プロフィールで退会した",
    {
      path: "/account",
      request: DELETE_ACCOUNT,
      ready: ({ ui }) => ui.click(button("退会する")),
      control: button("退会を確定する"),
      body: { ok: true },
      done: "",
      reloads: false,
    },
  ],
  ...OPERATIONS.flatMap(([name, operation]) =>
    operation.request === LEAVE_B || operation.request === DELETE_A
      ? [
          [
            `${name}で最後の所属を失った`,
            { ...operation, body: { ok: true, account_deleted: true } },
          ] as const,
        ]
      : [],
  ),
];

describe("アカウントが消えた後", () => {
  it.each(
    DELETIONS.flatMap(([name, operation]) => [
      [`${name}後、その画面のままでも`, operation, operation.path] as const,
      [`${name}後、別の画面へ移っていても`, operation, "/account/sessions"] as const,
    ]),
  )("%s、退会の後のログイン画面へ 1 回だけ移る", function* ([, operation, shown]) {
    const app = yield* openReady(operation);
    const sent = app.hold(operation.request);
    yield* press(app, operation);
    yield* app.visit(shown);
    expect(app.left).toEqual([]);
    yield* sent.answer(Response.json(operation.body));
    expect(app.left).toEqual([{ _tag: "LeaveAfterAccountDeleted" }]);
    expect(reloadsOf(app)).toBe(0);
  });
});
