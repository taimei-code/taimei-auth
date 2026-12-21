import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Effect, identity, Option } from "effect";

import {
  Dialog,
  type DialogMessage,
  hasHeldReportIn,
  releaseDialogsIn,
  ReportingDialog,
  type ReportingDialogModel,
  reportingDialogFoldsOf,
} from "../../foldkit/ui/dialog-view";
import {
  type FocusAfterClose,
  moveFocusTo,
  returnFocusToOpener,
} from "../../foldkit/ui/focus-after-close";
import { FIRST_DIALOG_CLOSING_MESSAGES } from "./dialog-resolvers";

type Holder = Readonly<{ dialog: ReportingDialogModel<string> }>;

const closed = (id: string): Holder => ({ dialog: ReportingDialog.init({ id }) });

const reportingFolds = reportingDialogFoldsOf<string>()({
  toParentMessage: identity<DialogMessage>,
  isClosingBlocked: () => false,
});

const opened = (id: string): Holder => reportingFolds.open(closed(id)).model;

const closing = (id: string): Holder => reportingFolds.close(opened(id)).model;

const releasedDialogIds = (discarded: unknown) =>
  releaseDialogsIn(discarded).map(({ name, args }) => ({ name, args }));

const release = (id: string) => ({ name: Dialog.ReleaseDialogResources.name, args: { id } });

describe("捨てる model の中の dialog の資源を放す", () => {
  test("Option と配列と入れ子の Submodel の中にある、開いた dialog を放す", () => {
    expect(
      releasedDialogIds(
        Option.some({
          _tag: "Members",
          model: { removal: opened("in-submodel"), transfers: [opened("in-array")] },
        }),
      ),
    ).toEqual([release("in-submodel"), release("in-array")]);
  });

  test("閉じる animation の途中の dialog も放す", () => {
    expect(releasedDialogIds({ deletion: closing("closing") })).toEqual([release("closing")]);
  });

  test("閉じた後の報告を持つ dialog も放す", () => {
    const reporting = reportingFolds.open({ dialog: ReportingDialog.init({ id: "reporting" }) });
    expect(releasedDialogIds({ removal: reporting.model })).toEqual([release("reporting")]);
  });

  test("閉じている dialog と、dialog を持たない値には何も出さない", () => {
    expect(releasedDialogIds({ deletion: closed("closed"), name: "x", count: 1 })).toEqual([]);
    expect(releasedDialogIds(Option.none())).toEqual([]);
  });
});

describe("捨てる model の中に、dialog が閉じた後に出すはずの報告が残っているかを答える", () => {
  const reportingOpened = reportingFolds.open({
    dialog: ReportingDialog.init({ id: "reporting" }),
  }).model;

  test("閉じる animation の途中で報告を持つ dialog が、Option と配列の中にあれば残っている", () => {
    const closingWithReport = reportingFolds.close(
      reportingFolds.reportAfterClose(reportingOpened, "report", returnFocusToOpener).model,
    ).model;

    expect(hasHeldReportIn(Option.some({ model: { transfers: [closingWithReport] } }))).toBe(true);
  });

  test("開いたまま報告を持つ dialog があれば残っている", () => {
    const openWithReport = reportingFolds.reportAfterClose(
      reportingOpened,
      "report",
      returnFocusToOpener,
    ).model;

    expect(hasHeldReportIn({ enrollment: openWithReport })).toBe(true);
  });

  test("報告を持たない dialog と、dialog を持たない値には残っていない", () => {
    expect(hasHeldReportIn({ removal: reportingOpened })).toBe(false);
    expect(hasHeldReportIn({ deletion: closing("closing"), name: "x" })).toBe(false);
    expect(hasHeldReportIn(Option.none())).toBe(false);
  });
});

describe("閉じ終わりの focus の行き先", () => {
  const FOCUS_TARGET_ID = "focus-target";
  const dialogSelector = `#${closed("reporting").dialog.id}`;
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

  const [PAINTED, ENDED] = FIRST_DIALOG_CLOSING_MESSAGES;

  const reportedAfterClosing = (focusAfterClose: FocusAfterClose) => {
    const reported = reportingFolds.reportAfterClose(
      opened("reporting"),
      "report",
      focusAfterClose,
    ).model;
    const closingHolder = reportingFolds.close(reported).model;
    return reportingFolds.fold(reportingFolds.fold(closingHolder, PAINTED).model, ENDED);
  };

  const closeDialogCommandsOf = (focusAfterClose: FocusAfterClose) => {
    const done = reportedAfterClosing(focusAfterClose);
    expect(done.outMessage).toBe("report");
    return (done.commands ?? []).filter(({ name }) => name === Dialog.CloseDialog.name);
  };

  const runAll = (commands: ReadonlyArray<{ effect: Effect.Effect<unknown, unknown, never> }>) =>
    Effect.runPromise(Effect.forEach(commands, ({ effect }) => Effect.ignore(effect)));

  test("報告を返す batch は、CloseDialog の Command を名前と引数のまま 1 つ出す", () => {
    const [opener] = closeDialogCommandsOf(returnFocusToOpener);
    const [focusing, ...rest] = closeDialogCommandsOf(moveFocusTo(FOCUS_TARGET_ID));
    expect(rest).toEqual([]);
    expect(opener?.name).toBe(Dialog.CloseDialog.name);
    expect({ name: focusing?.name, args: focusing?.args }).toEqual({
      name: opener?.name,
      args: opener?.args,
    });
  });

  test("moveFocusTo で報告を置くと、CloseDialog の Effect が dialog を閉じた後に、行き先の要素へ focus を移す", async () => {
    await runAll(closeDialogCommandsOf(moveFocusTo(FOCUS_TARGET_ID)));
    expect(queried).toEqual([dialogSelector, `#${FOCUS_TARGET_ID}`]);
    expect(focusCount).toBe(1);
  });

  test("returnFocusToOpener で報告を置くと、CloseDialog の Effect は dialog を閉じるだけで、行き先を探さない", async () => {
    await runAll(closeDialogCommandsOf(returnFocusToOpener));
    expect(queried).toEqual([dialogSelector]);
    expect(focusCount).toBe(0);
  });

  test("報告を置かずに閉じた時は、CloseDialog の Effect を包まず、行き先を探さない", async () => {
    const closingHolder = reportingFolds.close(opened("reporting")).model;
    const done = reportingFolds.fold(reportingFolds.fold(closingHolder, PAINTED).model, ENDED);
    expect(done.outMessage).toBeUndefined();
    await runAll(done.commands ?? []);
    expect(queried).not.toContain(`#${FOCUS_TARGET_ID}`);
    expect(focusCount).toBe(0);
  });

  test("閉じ終わった後は、行き先を持ち越さない", () => {
    const done = reportedAfterClosing(moveFocusTo(FOCUS_TARGET_ID));
    expect(done.model.dialog.focusAfterClose).toEqual(returnFocusToOpener);
    expect(Option.isNone(done.model.dialog.maybeOutMessageAfterClose)).toBe(true);
  });
});
