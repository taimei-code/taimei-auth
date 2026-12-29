import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  CREATED_CREDENTIAL,
  passkeyBrowser,
  REGISTRATION_OPTIONS,
} from "../../shared/__tests__/passkey-browser";
import {
  ALERT,
  answer,
  button,
  it,
  networkDown,
  passes,
  refused,
  UNEXPECTED_FAILURE,
} from "../../shared/__tests__/screen";
import { passkeyOnWire } from "../../shared/__tests__/wire-rows";
import {
  type AccountApp,
  accountWire,
  heading,
  MFA_STATUS,
  openAccountApp,
  SECURITY,
} from "./account-app";

const LIST = "GET /api/account/passkeys";
const OPTIONS = "POST /api/account/passkeys/registration-options";
const REGISTER = "POST /api/account/passkeys";
const DELETE = "POST /api/account/passkeys/passkey-1/delete";
const TITLE = heading("パスキー");
const PASSKEY = HtmlLocator.role("button", { name: /のパスキーを削除$/ });
const DONE = Locator.text("パスキーを登録しました。");

const listOf = (count: number) =>
  answer({ passkeys: Array.from({ length: count }, (_, index) => passkeyOnWire(index + 1)) });

const openSecurityPage = (count: number) =>
  openAccountApp(
    SECURITY,
    accountWire({ [LIST]: listOf(count), [OPTIONS]: answer(REGISTRATION_OPTIONS) }),
  );

const leaveAndReturn = Effect.fnUntraced(function* (app: AccountApp) {
  yield* app.visit("/account");
  yield* app.visit(SECURITY);
});

const registering = ({ ui }: AccountApp) => ui.click(button("登録する"));

const deleting = Effect.fnUntraced(function* ({ ui }: AccountApp) {
  yield* ui.click(PASSKEY);
  yield* ui.click(button("削除する"));
});

describe("パスキーを変える途中で、「戻る」「進む」で作り直したセキュリティの page", () => {
  it.each([
    ["登録の成功", REGISTER, 0, registering, answer({ ok: true }), 1],
    ["登録の失敗", REGISTER, 0, registering, refused("PasskeyRejected"), 0],
    ["削除の成功", DELETE, 1, deleting, answer({ ok: true }), 0],
    ["削除の失敗", DELETE, 1, deleting, refused("RateLimited"), 1],
  ] as const)(
    "前の page で送った%sが届くまで一覧を出さず、届いた後の一覧だけを出す",
    function* ([, request, before, operate, reply, after]) {
      yield* passkeyBrowser();
      const app = yield* openSecurityPage(before);
      const sent = app.hold(request);
      yield* operate(app);
      yield* leaveAndReturn(app);
      yield* app.ui.misses(TITLE);
      expect(app.api.countOf(LIST)).toBe(1);
      app.api.on(LIST, listOf(after));
      yield* sent.answer(reply);
      yield* app.ui.sees(TITLE);
      yield* app.ui.expect(PASSKEY).toHaveCount(after);
    },
  );

  it("browser の確認の間は待たせずに一覧を出し、登録が済むと読み直して知らせる", function* () {
    const confirmation = Promise.withResolvers<unknown>();
    yield* passkeyBrowser({ create: () => confirmation.promise });
    const app = yield* openSecurityPage(0);
    app.api.on(REGISTER, answer({ ok: true }));
    yield* registering(app);
    yield* leaveAndReturn(app);
    yield* app.ui.sees(TITLE);
    yield* app.ui.misses(PASSKEY);
    app.api.on(LIST, listOf(1));
    confirmation.resolve(CREATED_CREDENTIAL);
    yield* passes(0);
    yield* app.ui.sees(PASSKEY, DONE);
  });

  it("登録が失敗して応答を失っても、保存されていれば一覧に出し、登録したとは知らせない", function* () {
    const confirmation = Promise.withResolvers<unknown>();
    yield* passkeyBrowser({ create: () => confirmation.promise });
    const app = yield* openSecurityPage(0);
    app.api.on(REGISTER, networkDown);
    yield* registering(app);
    yield* leaveAndReturn(app);
    app.api.on(LIST, listOf(1));
    confirmation.resolve(CREATED_CREDENTIAL);
    yield* passes(0);
    yield* app.ui.sees(PASSKEY);
    yield* app.ui.misses(DONE);
  });

  it("登録が済んだ後の読み直しに失敗しても、読み込み中のまま止まらない", function* () {
    yield* passkeyBrowser();
    const app = yield* openSecurityPage(0);
    const sent = app.hold(REGISTER);
    yield* registering(app);
    yield* leaveAndReturn(app);
    app.api.on(MFA_STATUS, UNEXPECTED_FAILURE);
    yield* sent.answer(Response.json({ ok: true }));
    yield* app.ui.misses(Locator.text("読み込み中…"));
    yield* app.ui.sees(ALERT);
  });

  it("登録の保存を待つ間に頼んだ削除は、すぐに画面を離れても送る", function* () {
    const confirmation = Promise.withResolvers<unknown>();
    yield* passkeyBrowser({ create: () => confirmation.promise });
    const app = yield* openSecurityPage(1);
    app.hold(REGISTER);
    app.api.on(DELETE, answer({ ok: true }));
    yield* registering(app);
    yield* leaveAndReturn(app);
    confirmation.resolve(CREATED_CREDENTIAL);
    yield* passes(0);
    expect(app.api.countOf(REGISTER)).toBe(1);
    yield* deleting(app);
    yield* app.visit("/account");
    expect(app.api.countOf(DELETE)).toBe(1);
  });

  it("browser の確認を取り消した時は、読み直さず、知らせない", function* () {
    const confirmation = Promise.withResolvers<unknown>();
    yield* passkeyBrowser({ create: () => confirmation.promise });
    const app = yield* openSecurityPage(0);
    yield* registering(app);
    yield* leaveAndReturn(app);
    const reads = app.api.countOf(LIST);
    confirmation.reject(new DOMException("rejected", "NotAllowedError"));
    yield* passes(0);
    expect(app.api.countOf(LIST)).toBe(reads);
    yield* app.ui.misses(DONE);
  });
});
