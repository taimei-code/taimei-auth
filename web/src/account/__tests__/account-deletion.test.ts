import { describe, expect } from "bun:test";
import { Context, Effect, Fiber, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { describeOperation } from "../../shared/__tests__/operation-rules";
import {
  ALERT,
  answer,
  button,
  it,
  refused,
  responseLimitPasses,
  screenOf,
  TIMED_OUT,
  wire,
} from "../../shared/__tests__/screen";
import { AccountDeletion } from "../account-deletion";
import { OwnAccountDeletedSignal } from "../own-account-deleted-signal";
import { accountPageServices } from "./account-page";

const DELETE = "POST /api/account/delete";
const SIGN_OUT = "POST /api/auth/sign-out";

const OPEN = button("退会する");
const CONFIRM = button("退会を確定する");
const CANCEL = button("キャンセル");
const DIALOG = HtmlLocator.role("dialog", { name: "退会の確認" });

const LAST_OWNER = "所有者として残っている事業所があります。先に委譲または削除してください。";
const FAILED = "退会処理に失敗しました";

const openDeletion = Effect.fnUntraced(function* () {
  const api = wire({ [DELETE]: answer({ ok: true }), [SIGN_OUT]: answer({ success: true }) });
  const services = yield* Layer.build(accountPageServices(api));
  const announcement = yield* Effect.forkScoped(
    Context.get(services, OwnAccountDeletedSignal).raised,
  );
  const screen = yield* screenOf(
    HtmlPlay.make(AccountDeletion.pipe(Component.provide(Layer.succeedContext(services))), {}),
    api,
  );
  return { ...screen, isAnnounced: () => announcement.pollUnsafe() !== undefined };
});

const confirming = Effect.fnUntraced(function* () {
  const opened = yield* openDeletion();
  yield* opened.ui.click(OPEN);
  return opened;
});

describe("退会の欄と確認の dialog", () => {
  it("取り消せないことを添えて欄を出し、開いた dialog は題と説明と 2 つのボタンを出し、キャンセルすると何も送らずに閉じる", function* () {
    const { ui, api } = yield* openDeletion();
    yield* ui.sees(
      HtmlLocator.role("heading", { name: "危険な操作" }),
      Locator.text("アカウントを削除"),
      Locator.text("すべてのデータが削除され、復元できません。"),
    );
    yield* ui.misses(DIALOG, ALERT);
    yield* ui.click(OPEN);
    yield* ui.sees(
      DIALOG,
      Locator.text("本当にアカウントを削除しますか? この操作は取り消せません。"),
    );
    yield* ui.enabled(CANCEL, CONFIRM);
    yield* ui.click(CANCEL);
    yield* ui.misses(DIALOG);
    expect(api.countOf(DELETE)).toBe(0);
  });

  it("退会が済むと、ログアウトを 1 回送ってから、アカウントが消えたことを application に伝える。dialog は送信中のままにする", function* () {
    const { ui, api, emitted, isAnnounced } = yield* confirming();
    const deletion = api.hold(DELETE);
    const signOut = api.hold(SIGN_OUT);
    yield* ui.clickTwiceAtOnce(CONFIRM);
    yield* ui.blocked(CANCEL, CONFIRM);
    yield* ui.expect(button("閉じる")).toBeDisabled();
    yield* deletion.answer(Response.json({ ok: true }));
    expect(isAnnounced()).toBe(false);
    yield* signOut.answer(Response.json({ success: true }));
    yield* ui.sees(DIALOG);
    yield* ui.blocked(CONFIRM);
    expect(isAnnounced()).toBe(true);
    expect(api.countOf(DELETE)).toBe(1);
    expect(api.countOf(SIGN_OUT)).toBe(1);
    expect(emitted).toEqual([]);
  });

  it("退会は済んだがログアウトの応答が返らない時も、上限の時間で待つのをやめ、アカウントが消えたことを伝える", function* () {
    const { ui, api, isAnnounced } = yield* confirming();
    api.hold(SIGN_OUT);
    yield* ui.click(CONFIRM);
    expect(isAnnounced()).toBe(false);
    yield* responseLimitPasses;
    expect(isAnnounced()).toBe(true);
  });

  it("拒まれると、ログアウトも知らせもせず、dialog が閉じ終わってから欄に理由を出し、開き直すと消す", function* () {
    const { ui, api, isAnnounced } = yield* confirming();
    api.on(DELETE, refused("LastOwner"));
    yield* ui.click(CONFIRM);
    yield* ui.misses(DIALOG, ALERT);
    yield* ui.finishClosingDialog;
    yield* ui.expect(ALERT).toHaveText(LAST_OWNER);
    expect(api.countOf(SIGN_OUT)).toBe(0);
    expect(isAnnounced()).toBe(false);
    yield* ui.click(OPEN);
    yield* ui.click(CANCEL);
    yield* ui.finishClosingDialog;
    yield* ui.misses(ALERT);
  });
});

describeOperation("退会", {
  open: confirming,
  start: { button: CONFIRM },
  request: DELETE,
  failures: [
    ["LastOwner", LAST_OWNER],
    ["NotFound", FAILED],
    ["Unexpected", FAILED],
  ],
  timedOut: TIMED_OUT,
  shows: ({ ui, emitted }, text) =>
    Effect.gen(function* () {
      yield* ui.misses(DIALOG);
      yield* ui.finishClosingDialog;
      yield* ui.expect(ALERT).toHaveText(text);
      expect(emitted).toEqual([]);
    }),
});

describe("アカウントが消えた知らせ", () => {
  it.each([
    ["消えた応答", true],
    ["消えていない応答", false],
  ])("送った側が中断しても要求を最後まで待ち、%sに応じて知らせる", function* ([, deleted]) {
    const raised = yield* Effect.gen(function* () {
      const signal = yield* OwnAccountDeletedSignal;
      const announcement = yield* Effect.forkScoped(signal.raised);
      const answered = Effect.as(
        Effect.promise(() => new Promise<void>((resolve) => queueMicrotask(resolve))),
        deleted,
      );
      const requesting = yield* Effect.forkScoped(
        signal.raisedAfter(answered, (isDeleted) => isDeleted),
      );
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(requesting);
      yield* Effect.yieldNow;
      return announcement.pollUnsafe() !== undefined;
    }).pipe(Effect.provide(OwnAccountDeletedSignal.layer));
    expect(raised).toBe(deleted);
  });
});
