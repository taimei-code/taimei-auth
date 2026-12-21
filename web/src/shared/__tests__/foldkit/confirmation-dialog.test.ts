import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";

import {
  ConfirmationDialog,
  confirmationFoldsOf,
  revise,
  submit,
} from "../../foldkit/ui/confirmation-dialog";
import {
  type FocusAfterClose,
  moveFocusTo,
  returnFocusToOpener,
} from "../../foldkit/ui/focus-after-close";
import { Dialog, hasHeldReportIn, releaseDialogsIn } from "../../foldkit/ui/dialog-view";
import { FIRST_DIALOG_CLOSING_MESSAGES } from "./dialog-resolvers";

const Model = Schema.Struct({
  confirmation: ConfirmationDialog.Model({
    target: Schema.String,
    draft: Schema.Struct({ text: Schema.String }),
    submitted: Schema.Struct({ id: Schema.String }),
    report: Schema.String,
  }),
});
type Model = typeof Model.Type;

const folds = confirmationFoldsOf<Model>()(({ message }) => message);

const closed: Model = { confirmation: ConfirmationDialog.init({ id: "confirmation" }) };

const opened = (): Model => folds.open(closed, { target: "対象", draft: { text: "下書き" } }).model;

const submitted = (): Model =>
  folds.confirm(opened(), ({ draft }) =>
    submit({ model: opened(), draft, submitted: { id: "送った" }, commands: [] }),
  ).model;

const [PAINTED, ENDED] = FIRST_DIALOG_CLOSING_MESSAGES;

const closedFully = (closing: Model) => folds.fold(folds.fold(closing, PAINTED).model, ENDED);

const contextText = (model: Model) =>
  Option.map(folds.contextOf(model), ({ target, draft }) => `${target}/${draft.text}`);

describe("確認の dialog の 4 つの状態", () => {
  test("閉じている間は対象も下書きも無く、開くと確認中になる", () => {
    expect(folds.contextOf(closed)).toEqual(Option.none());
    expect(contextText(opened())).toEqual(Option.some("対象/下書き"));
    expect(folds.isSubmitting(opened())).toBe(false);
  });

  test("確認中にだけ確定を受け、確定の内容は確認中の対象と下書きから作る", () => {
    const seen: Array<string> = [];
    const confirmWith = (model: Model) =>
      folds.confirm(model, ({ target, draft }) => {
        seen.push(`${target}/${draft.text}`);
        return submit({ model, draft, submitted: { id: "送った" }, commands: [] });
      });
    confirmWith(closed);
    confirmWith(submitted());
    expect(seen).toEqual([]);
    confirmWith(opened());
    expect(seen).toEqual(["対象/下書き"]);
  });

  test("下書きを直せるのは確認中だけで、確認の見直しは確認中のまま下書きを変える", () => {
    const edited = folds.reviseDraft(opened(), (draft) => ({ text: `${draft.text}!` })).model;
    expect(contextText(edited)).toEqual(Option.some("対象/下書き!"));
    expect(folds.reviseDraft(submitted(), () => ({ text: "x" })).model).toEqual(submitted());
    const revised = folds.confirm(opened(), ({ draft }) =>
      revise({ draft: { text: `${draft.text}?` }, commands: [] }),
    ).model;
    expect(contextText(revised)).toEqual(Option.some("対象/下書き?"));
    expect(folds.isSubmitting(revised)).toBe(false);
  });

  test("送信中は取消と閉じる要求を受けず、送信中として数える", () => {
    expect(folds.isSubmitting(submitted())).toBe(true);
    expect(folds.cancel(submitted()).model).toEqual(submitted());
    expect(folds.fold(submitted(), Dialog.Message.RequestedClose()).model).toEqual(submitted());
  });

  test("取消の後は閉じかけになり、対象と下書きは閉じる animation の間だけ残り、閉じ終わると消える", () => {
    const closing = folds.cancel(opened()).model;
    expect(contextText(closing)).toEqual(Option.some("対象/下書き"));
    expect(folds.isVisible(closing)).toBe(true);
    expect(
      folds.confirm(closing, () =>
        submit({ model: closing, draft: { text: "" }, submitted: { id: "" }, commands: [] }),
      ).model,
    ).toEqual(closing);
    const done = closedFully(closing);
    expect(folds.contextOf(done.model)).toEqual(Option.none());
    expect(done.outMessage).toBeUndefined();
  });

  test("送信の結果で閉じる時は、閉じる animation の間も送信中のまま、閉じ終わりに報告を 1 回だけ返す", () => {
    const closing = folds.closeThen(submitted(), "報告", returnFocusToOpener);
    expect(closing.outMessage).toBeUndefined();
    expect(folds.isSubmitting(closing.model)).toBe(true);
    const done = closedFully(closing.model);
    expect(done.outMessage).toBe("報告");
    expect(folds.isSubmitting(done.model)).toBe(false);
    expect(folds.fold(done.model, ENDED).outMessage).toBeUndefined();
  });

  test("閉じる animation の途中に開き直すと、前の報告をその時に 1 回返し、新しい対象で確認中になる", () => {
    const closing = folds.closeThen(submitted(), "報告", returnFocusToOpener).model;
    const reopened = folds.open(closing, { target: "新しい対象", draft: { text: "" } });
    expect(reopened.outMessage).toBe("報告");
    expect(contextText(reopened.model)).toEqual(Option.some("新しい対象/"));
    expect(folds.fold(reopened.model, ENDED).outMessage).toBeUndefined();
  });

  test("確認中か送信中の dialog への開く操作は何もしない", () => {
    const again = { target: "別", draft: { text: "別" } };
    expect(folds.open(opened(), again).model).toEqual(opened());
    expect(folds.open(submitted(), again).model).toEqual(submitted());
  });

  test("送信中に確認へ戻せ、戻した確認では下書きを変えられる", () => {
    const returned = folds.returnToConfirming(submitted(), (draft) => ({ text: `${draft.text}+` }));
    expect(contextText(returned.model)).toEqual(Option.some("対象/下書き+"));
    expect(folds.isSubmitting(returned.model)).toBe(false);
    expect(folds.returnToConfirming(opened(), () => ({ text: "x" })).model).toEqual(opened());
  });

  test("確認中の dialog の表示に失敗すると、閉じた状態へ戻り、下書きは残らない", () => {
    const failed = folds.fold(opened(), Dialog.Message.FailedShowDialog());
    expect(folds.contextOf(failed.model)).toEqual(Option.none());
    expect(folds.isVisible(failed.model)).toBe(false);
  });

  test("送信中の dialog の表示に失敗しても送信中のまま応答を待ち、応答で閉じた状態へ戻して報告を返す", () => {
    const failed = folds.fold(submitted(), Dialog.Message.FailedShowDialog());
    expect(folds.isSubmitting(failed.model)).toBe(true);
    const settled = folds.closeThen(failed.model, "報告", returnFocusToOpener);
    expect(settled.outMessage).toBe("報告");
    expect(folds.contextOf(settled.model)).toEqual(Option.none());
  });

  test("送信中でなければ、結果で閉じる操作は何もしない", () => {
    expect(folds.closeThen(opened(), "報告", returnFocusToOpener).model).toEqual(opened());
    expect(folds.closeQuietly(closed).model).toEqual(closed);
  });
});

describe("捨てる model の中の確認の dialog", () => {
  const held = (): Model => folds.closeThen(submitted(), "報告", returnFocusToOpener).model;

  const releasedIds = (discarded: unknown) => releaseDialogsIn(discarded).map(({ args }) => args);

  test("Option と配列の中の model に入れ子になった、開いている dialog と閉じる途中の dialog の資源を放す", () => {
    expect(releasedIds(Option.some({ page: { list: [opened()] }, other: closed }))).toEqual([
      { id: "confirmation" },
    ]);
    expect(releasedIds({ page: held() })).toEqual([{ id: "confirmation" }]);
    expect(releasedIds({ page: closed })).toEqual([]);
  });

  test("閉じる途中で報告を持つ確認の dialog があれば、入れ子の中でも残っているとみなす", () => {
    expect(hasHeldReportIn(Option.some({ page: { list: [held()] } }))).toBe(true);
  });

  test("報告を持たない確認の dialog と、確認の dialog を持たない値には残っていない", () => {
    const cancelled = folds.cancel(opened()).model;
    expect(hasHeldReportIn({ page: cancelled })).toBe(false);
    expect(hasHeldReportIn({ page: submitted() })).toBe(false);
    expect(hasHeldReportIn({ page: closed, name: "x" })).toBe(false);
    expect(hasHeldReportIn(Option.none())).toBe(false);
  });
});

describe("閉じ終わりの focus の行き先", () => {
  const FOCUS_TARGET_ID = "focus-target";
  const dialogSelector = `#${closed.confirmation.dialog.id}`;
  const STUBBED_GLOBALS = [
    "HTMLElement",
    "HTMLDialogElement",
    "requestAnimationFrame",
    "document",
  ] as const;
  const originals = STUBBED_GLOBALS.map((key) => [key, Reflect.get(globalThis, key)] as const);
  let queried: Array<string> = [];
  let focusCount = 0;

  class StubElement {
    focus() {
      focusCount += 1;
    }
    hasAttribute() {
      return true;
    }
    setAttribute() {}
  }

  class StubDialogElement {}

  beforeEach(() => {
    queried = [];
    focusCount = 0;
    Object.assign(globalThis, {
      HTMLElement: StubElement,
      HTMLDialogElement: StubDialogElement,
      requestAnimationFrame: (callback: () => void) => queueMicrotask(callback),
      document: {
        querySelector: (selector: string) => {
          queried.push(selector);
          return selector === `#${FOCUS_TARGET_ID}` ? new StubElement() : null;
        },
      },
    });
  });

  afterEach(() => {
    for (const [key, original] of originals) {
      if (original === undefined) {
        Reflect.deleteProperty(globalThis, key);
      } else {
        Reflect.set(globalThis, key, original);
      }
    }
  });

  const closeDialogCommandsOf = (focusAfterClose: FocusAfterClose) => {
    const closing = folds.closeThen(submitted(), "報告", focusAfterClose).model;
    const done = closedFully(closing);
    expect(done.outMessage).toBe("報告");
    return (done.commands ?? []).filter(({ name }) => name === Dialog.CloseDialog.name);
  };

  const runAll = (commands: ReadonlyArray<{ effect: Effect.Effect<unknown, unknown, never> }>) =>
    Effect.runPromise(Effect.forEach(commands, ({ effect }) => Effect.ignore(effect)));

  test("閉じ終わりに閉じた状態へ移る batch は、CloseDialog の Command を名前と引数のまま 1 つ出す", async () => {
    const [opener] = closeDialogCommandsOf(returnFocusToOpener);
    const [focusing, ...rest] = closeDialogCommandsOf(moveFocusTo(FOCUS_TARGET_ID));
    expect(rest).toEqual([]);
    expect(opener?.name).toBe(Dialog.CloseDialog.name);
    expect({ name: focusing?.name, args: focusing?.args }).toEqual({
      name: opener?.name,
      args: opener?.args,
    });
  });

  test("moveFocusTo で閉じると、CloseDialog の Effect が dialog を閉じた後に、行き先の要素へ focus を移す", async () => {
    await runAll(closeDialogCommandsOf(moveFocusTo(FOCUS_TARGET_ID)));
    expect(queried).toEqual([dialogSelector, `#${FOCUS_TARGET_ID}`]);
    expect(focusCount).toBe(1);
  });

  test("returnFocusToOpener で閉じると、CloseDialog の Effect は dialog を閉じるだけで、行き先を探さない", async () => {
    await runAll(closeDialogCommandsOf(returnFocusToOpener));
    expect(queried).toEqual([dialogSelector]);
    expect(focusCount).toBe(0);
  });

  test("取消で閉じた時は、行き先を探さない", async () => {
    const cancelled = closedFully(folds.cancel(opened()).model);
    await runAll(cancelled.commands ?? []);
    expect(queried).not.toContain(`#${FOCUS_TARGET_ID}`);
    expect(focusCount).toBe(0);
  });

  test("行き先の要素が無くても、CloseDialog の Effect は失敗せず、結果の Message を返す", async () => {
    const [command] = closeDialogCommandsOf(moveFocusTo("missing"));
    const message = await Effect.runPromise(command?.effect ?? Effect.die("no command"));
    expect(message).toEqual(Dialog.Message.CompletedCloseDialog());
    expect(queried).toContain("#missing");
  });
});
