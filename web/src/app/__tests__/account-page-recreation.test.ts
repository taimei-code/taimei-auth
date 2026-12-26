import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ALERT, answer, button, it, refused } from "../../shared/__tests__/screen";
import {
  accountWire,
  ADD_COMPANY,
  ADDED_COMPANY,
  COMPANIES,
  COMPANY_A,
  COMPANY_B,
  companyName,
  dialog,
  email,
  LEAVE_A,
  leaveOf,
  logout,
  memberRowOf,
  MEMBERS,
  members,
  MEMBERS_A,
  MEMBERS_B,
  MEMBERSHIPS,
  memberships,
  NOT_OWNER,
  openAccountApp,
  rowOf,
  SECURITY,
  SETTINGS,
  switcher,
  switchOf,
  TRANSFER_A,
  UPDATE_A,
  UPDATED_A,
} from "./account-app";

const RENAMED_A = { ...COMPANY_A, company_name: "事業所A2" };
const DEMOTED_A = { ...COMPANY_A, role: "ADMIN" };
const OWNED_B = { ...COMPANY_B, role: "OWNER" };

const leaveOfLabel = (label: string) => button(`「${label}」から抜ける`);

const switchToB = Effect.fnUntraced(function* (path: string) {
  const api = accountWire({
    [MEMBERSHIPS]: memberships(COMPANY_A.company_id, [COMPANY_A, OWNED_B]),
  });
  const app = yield* openAccountApp(path, api);
  const switched = () => {
    api.on(MEMBERSHIPS, memberships(OWNED_B.company_id, [COMPANY_A, OWNED_B]));
    return app.ui.change(switcher, OWNED_B.company_id);
  };
  return { app, switched };
});

const transferringA = Effect.fnUntraced(function* (path: string) {
  const app = yield* openAccountApp(COMPANIES);
  app.api.on(LEAVE_A, refused("LastOwner"));
  yield* app.ui.click(leaveOf("事業所A"));
  yield* app.ui.click(button(/のオーナーを委譲$/));
  const transfer = app.hold(TRANSFER_A);
  yield* app.ui.click(button(/ に委譲$/));
  yield* app.visit(path);
  const demoted = Effect.suspend(() => {
    app.api.on(MEMBERSHIPS, memberships(COMPANY_A.company_id, [DEMOTED_A, COMPANY_B]));
    return transfer.answer(Response.json({ ok: true }));
  });
  return { app, demoted };
});

describe("現在の事業所か役割が変わると、事業所に依る page を作り直す", () => {
  it("事業所設定の書きかけを残さず、新しい事業所の値を出す", function* () {
    const { app, switched } = yield* switchToB(SETTINGS);
    yield* app.ui.type(companyName, "書きかけの名前");
    yield* switched();
    yield* app.ui.expect(companyName).toHaveValue(OWNED_B.company_name);
    yield* app.ui.expect(HtmlLocator.label("個人事業主")).toBeChecked();
  });

  it("メンバーの画面の書きかけを残さず、新しい事業所の一覧を読み、前の事業所の遅れた一覧は描かない", function* () {
    const api = accountWire();
    const listOfA = api.hold(MEMBERS_A);
    const app = yield* openAccountApp(MEMBERS, api);
    yield* app.ui.type(email, "draft@example.com");
    api.on(MEMBERSHIPS, memberships(COMPANY_B.company_id));
    yield* app.ui.change(switcher, COMPANY_B.company_id);
    yield* app.ui.expect(email).toHaveValue("");
    yield* app.ui.sees(memberRowOf("user-b"));
    yield* listOfA.answer(members("OWNER", "user-mate", "仲間")());
    yield* app.ui.sees(memberRowOf("user-b"));
    yield* app.ui.misses(memberRowOf("user-mate"));
    expect(api.countOf(MEMBERS_B)).toBe(1);
  });

  it("役割だけが OWNER から ADMIN になると、事業所設定はオーナーのみの案内になる", function* () {
    const { app, demoted } = yield* transferringA(SETTINGS);
    yield* app.ui.sees(companyName);
    yield* demoted;
    yield* app.ui.sees(NOT_OWNER);
    yield* app.ui.misses(companyName);
  });

  it("役割だけが変わっても、メンバーの画面の書きかけを残さない", function* () {
    const { app, demoted } = yield* transferringA(MEMBERS);
    yield* app.ui.type(email, "draft@example.com");
    yield* demoted;
    yield* app.ui.expect(email).toHaveValue("");
  });
});

describe("page を作り直さずに、新しい事業所の値を渡す", () => {
  it("事業所の名前だけが変わると、事業所設定の書きかけと開いた削除の dialog を保つ", function* () {
    const app = yield* openAccountApp(COMPANIES);
    const add = app.hold(ADD_COMPANY);
    yield* app.ui.click(button("事業所を追加"));
    yield* app.ui.type(companyName, "新事業所");
    yield* app.ui.click(button("作成する"));
    yield* app.visit(SETTINGS);
    yield* app.ui.type(companyName, "書きかけの名前");
    yield* app.ui.click(button("削除する"));
    app.api.on(MEMBERSHIPS, memberships(COMPANY_A.company_id, [RENAMED_A, COMPANY_B]));
    yield* add.answer(Response.json(ADDED_COMPANY));
    yield* app.ui.sees(
      dialog("事業所削除の確認"),
      Locator.text("「事業所A2」を削除します。この操作は元に戻せません。"),
    );
    yield* app.ui.click(button("キャンセル"));
    yield* app.ui.expect(companyName).toHaveValue("書きかけの名前");
  });

  it("プロフィールの書きかけを保って、切り替えた先の事業所を出す", function* () {
    const { app, switched } = yield* switchToB("/account");
    const name = HtmlLocator.label("名前");
    yield* app.ui.type(name, "書きかけの名前");
    yield* switched();
    yield* app.ui.sees(Locator.text("事業所B (オーナー)"));
    yield* app.ui.expect(name).toHaveValue("書きかけの名前");
  });

  it("所属事業所の画面の拒まれた旨を保って、切り替えた先を選択中にする", function* () {
    const { app, switched } = yield* switchToB(COMPANIES);
    app.api.on(LEAVE_A, refused("LastOwner"));
    yield* app.ui.click(leaveOf("事業所A"));
    yield* switched();
    yield* app.ui.sees(ALERT, switchOf("事業所A"), rowOf("事業所B"));
    yield* app.ui.misses(switchOf("事業所B"));
  });
});

describe("page を離れて戻った後に届いた、保存の成功", () => {
  it("触っていない入力欄は新しい名前になり、次の保存は新しい名前を送る", function* () {
    const app = yield* openAccountApp(SETTINGS);
    const save = app.hold(UPDATE_A);
    yield* app.ui.type(companyName, RENAMED_A.company_name);
    yield* app.ui.click(button("保存"));
    yield* app.visit(SECURITY);
    yield* app.ui.sees(logout);
    yield* app.visit(SETTINGS);
    yield* app.ui.expect(companyName).toHaveValue(COMPANY_A.company_name);
    app.api.on(MEMBERSHIPS, memberships(COMPANY_A.company_id, [RENAMED_A]));
    yield* save.answer(Response.json(UPDATED_A));
    yield* app.ui.expect(companyName).toHaveValue(RENAMED_A.company_name);
    yield* app.ui.click(HtmlLocator.label("個人事業主"));
    app.api.on(UPDATE_A, () => Response.json(UPDATED_A));
    yield* app.ui.click(button("保存"));
    expect(app.api.bodyOf(UPDATE_A)).toEqual({
      name: RENAMED_A.company_name,
      org_code: "PERSONAL",
    });
  });
});

describe("同じ名前の事業所に 2 つ所属している時", () => {
  const TWIN = { ...COMPANY_B, company_id: "company-twin42", company_name: COMPANY_A.company_name };
  const labelOf = (digits: string) => `事業所A (ID の末尾 ${digits})`;

  it("切り替えの欄、行の button、抜けた知らせのどれにも、見分けるための ID の末尾を付ける", function* () {
    const app = yield* openAccountApp(
      COMPANIES,
      accountWire({
        [MEMBERSHIPS]: memberships(COMPANY_A.company_id, [COMPANY_A, TWIN]),
        [LEAVE_A]: answer({ ok: true, account_deleted: false }),
      }),
    );
    yield* app.ui.expect(switcher).toHaveText(/ID の末尾 pany-a\).*ID の末尾 twin42\)/);
    yield* app.ui.sees(
      button(`「${labelOf("twin42")}」に切替`),
      button(`「${labelOf("twin42")}」から抜ける`),
      leaveOfLabel(labelOf("pany-a")),
    );
    app.api.on(MEMBERSHIPS, memberships(TWIN.company_id, [TWIN]));
    yield* app.ui.click(leaveOfLabel(labelOf("pany-a")));
    yield* app.ui.sees(
      Locator.text(`「${labelOf("pany-a")}」から抜けました。`),
      leaveOfLabel("事業所A"),
    );
  });

  it("名前が違う事業所には付けない", function* () {
    const app = yield* openAccountApp(COMPANIES);
    yield* app.ui.sees(leaveOf("事業所A"), leaveOf("事業所B"));
    yield* app.ui.misses(Locator.text("ID の末尾"));
  });
});
