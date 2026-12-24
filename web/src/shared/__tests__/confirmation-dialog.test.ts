import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { ENABLED } from "./enabled";
import { type Confirmation, ConfirmationDialog, revise, submit } from "../ui/confirmation-dialog";
import { FocusAfterClose, moveFocusTo, returnFocusToOpener } from "../ui/focus-after-close";
import { asFocusTarget, focusTarget } from "../ui/focus-target";
import { runOnTestHost, runScoped } from "./effect-ui-runners";

type Target = string;
type Draft = Readonly<{ text: string }>;
type Submitted = Readonly<{ id: string }>;
type Subject = Confirmation<Target, Draft, Submitted>;

const initialSubject = (): Subject => ConfirmationDialog.init;

const closed = initialSubject();

const REPORT = "報告";

const FOCUS_TARGET_ID = "focus-target";

const OPENING = { target: "対象", text: "下書き", commandIds: null };

const CommandIds = Schema.NullOr(Schema.Array(Schema.String));

const PageMessage = UiSchema.TaggedEnum({
  ...ConfirmationDialog.closeMessages,
  PressedOpen: { target: Schema.String, text: Schema.String, commandIds: CommandIds },
  PressedSubmit: { text: Schema.NullOr(Schema.String), commandIds: CommandIds },
  PressedRevise: {
    text: Schema.NullOr(Schema.String),
    suffix: Schema.String,
    commandIds: CommandIds,
  },
  PressedEdit: { suffix: Schema.String },
  PressedFinish: { focusAfterClose: FocusAfterClose },
  PressedFinishQuietly: {},
  PressedReturnToConfirming: { suffix: Schema.String, commandIds: CommandIds },
  PressedReadSubmitting: {},
});

const PageEvents = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

const PageModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({
    target: Schema.String,
    draft: Schema.Struct({ text: Schema.String }),
    submitted: Schema.Struct({ id: Schema.String }),
  }),
  seen: Schema.Array(Schema.String),
});

const commandsFor = (ids: ReadonlyArray<string> | null) => (ids ?? []).map((id) => focusTarget(id));

const Page = Html.component({
  name: "ConfirmationPage",
  model: PageModel,
  message: PageMessage,
  events: PageEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init, seen: [] }),
  update: {
    RequestedCloseConfirmation: ConfirmationDialog.closeHandlers.RequestedCloseConfirmation,
    SettledConfirmationClose: ConfirmationDialog.closeHandlers.SettledConfirmationClose,
    PressedOpen: ($, { target, text, commandIds }) =>
      ConfirmationDialog.open($, { target, draft: { text }, commands: commandsFor(commandIds) }),
    PressedSubmit: ($, { text, commandIds }) => {
      const seen: Array<string> = [];
      return ConfirmationDialog.confirm($, ({ target, draft }) => {
        seen.push(`${target}/${draft.text}`);
        return submit({
          draft: { text: text ?? draft.text },
          submitted: { id: "送った" },
          commands: commandsFor(commandIds),
        });
      }).evolve({ seen });
    },
    PressedRevise: ($, { text, suffix, commandIds }) =>
      ConfirmationDialog.confirm($, ({ draft }) =>
        revise({
          draft: { text: text ?? `${draft.text}${suffix}` },
          commands: commandsFor(commandIds),
        }),
      ),
    PressedEdit: ($, { suffix }) =>
      ConfirmationDialog.reviseDraft($, (draft) => ({ text: `${draft.text}${suffix}` })),
    PressedFinish: ($, { focusAfterClose }) =>
      ConfirmationDialog.closeThen($, PageEvents.Reported({ report: REPORT }), focusAfterClose),
    PressedFinishQuietly: ($) => ConfirmationDialog.closeQuietly($),
    PressedReturnToConfirming: ($, { suffix, commandIds }) => {
      const change = (draft: Draft) => ({ text: `${draft.text}${suffix}` });
      return commandIds === null
        ? ConfirmationDialog.returnToConfirming($, change)
        : ConfirmationDialog.returnToConfirming($, change, commandsFor(commandIds));
    },
    PressedReadSubmitting: ($) =>
      ConfirmationDialog.whileSubmitting($, ({ target, draft, submitted }) =>
        $.evolve({ seen: [`${target}/${draft.text}/${submitted.id}`] }),
      ),
  },
  view: (h, model) =>
    h.div.children(
      asFocusTarget(h.h1, FOCUS_TARGET_ID).children("見出し"),
      [
        { label: "開く", message: PageMessage.PressedOpen(OPENING) },
        { label: "取消", message: PageMessage.RequestedCloseConfirmation() },
        { label: "送信", message: PageMessage.PressedSubmit({ text: null, commandIds: null }) },
        {
          label: "Opener に戻して終える",
          message: PageMessage.PressedFinish({ focusAfterClose: returnFocusToOpener }),
        },
        {
          label: "見出しへ移して終える",
          message: PageMessage.PressedFinish({ focusAfterClose: moveFocusTo(FOCUS_TARGET_ID) }),
        },
        {
          label: "無い要素へ移して終える",
          message: PageMessage.PressedFinish({ focusAfterClose: moveFocusTo("missing") }),
        },
        { label: "報告せず終える", message: PageMessage.PressedFinishQuietly() },
        { label: "閉じ終わり", message: PageMessage.SettledConfirmationClose() },
      ].map(({ label, message }) => h.button.on("click", message).children(label)),
      ConfirmationDialog.view(h, model.confirmation, {
        key: "confirmation",
        title: "確認",
        description: "確認の説明",
        body: [
          h.p.children(
            Option.getOrElse(
              Option.map(
                ConfirmationDialog.contextOf(model.confirmation),
                ({ target, draft }) => `${target}/${draft.text}`,
              ),
              () => "",
            ),
          ),
        ],
      }),
    ),
});

const onDialog = (body: (dialog: ReturnType<typeof dialogOn>) => void) =>
  runScoped(Effect.map(Story.make(Page, {}), (story) => body(dialogOn(story))));

const dialogOn = (story: Story.Steps<typeof Page>) => {
  const operate = (confirmation: Subject, message: typeof PageMessage.Type) => {
    story.given((model) => ({ ...model, confirmation, seen: [] })).send(message);
    const commands = story.pending.map(({ command }) => command);
    const events = story.current.emitted;
    for (const event of events) {
      story.emitted(event);
    }
    for (const _command of commands) {
      story.resolve(HtmlCommand.Focus, { found: true });
    }
    return {
      confirmation: story.model.confirmation,
      reports: events.map(({ report }) => report),
      commands,
      seen: story.model.seen,
    };
  };
  const open = (
    confirmation: Subject,
    { target, text }: Readonly<{ target: string; text: string }>,
    commandIds: ReadonlyArray<string> | null = null,
  ) => operate(confirmation, PageMessage.PressedOpen({ target, text, commandIds }));
  const confirmSubmitting = (
    confirmation: Subject,
    text: string | null = null,
    commandIds: ReadonlyArray<string> | null = null,
  ) => operate(confirmation, PageMessage.PressedSubmit({ text, commandIds }));
  const confirmRevising = (
    confirmation: Subject,
    change: Readonly<{ text?: string; suffix?: string; commandIds?: ReadonlyArray<string> }>,
  ) =>
    operate(
      confirmation,
      PageMessage.PressedRevise({
        text: change.text ?? null,
        suffix: change.suffix ?? "",
        commandIds: change.commandIds ?? null,
      }),
    );
  const closeThen = (confirmation: Subject, focusAfterClose: FocusAfterClose) =>
    operate(confirmation, PageMessage.PressedFinish({ focusAfterClose }));
  const opened = () => open(closed, OPENING).confirmation;
  return {
    open,
    confirmSubmitting,
    confirmRevising,
    closeThen,
    opened,
    submitted: () => confirmSubmitting(opened()).confirmation,
    cancel: (confirmation: Subject) =>
      operate(confirmation, PageMessage.RequestedCloseConfirmation()),
    settle: (confirmation: Subject) =>
      operate(confirmation, PageMessage.SettledConfirmationClose()),
    reviseDraft: (confirmation: Subject, suffix: string) =>
      operate(confirmation, PageMessage.PressedEdit({ suffix })),
    closeQuietly: (confirmation: Subject) =>
      operate(confirmation, PageMessage.PressedFinishQuietly()),
    returnToConfirming: (
      confirmation: Subject,
      suffix: string,
      commandIds: ReadonlyArray<string> | null = null,
    ) => operate(confirmation, PageMessage.PressedReturnToConfirming({ suffix, commandIds })),
    readSubmitting: (confirmation: Subject) =>
      operate(confirmation, PageMessage.PressedReadSubmitting()),
  };
};

const contextText = (confirmation: Subject) =>
  Option.map(
    ConfirmationDialog.contextOf(confirmation),
    ({ target, draft }) => `${target}/${draft.text}`,
  );

const described = (commands: ReadonlyArray<Readonly<{ name: string; args: unknown }>>) =>
  commands.map(({ name, args }) => ({ name, args: JSON.stringify(args) }));

describe("確認の dialog の 4 つの状態", () => {
  test("閉じている間は対象も下書きも無く、開くと確認中になる", () =>
    onDialog((dialog) => {
      expect(ConfirmationDialog.contextOf(closed)).toEqual(Option.none());
      expect(contextText(dialog.opened())).toEqual(Option.some("対象/下書き"));
      expect(ConfirmationDialog.isSubmitting(dialog.opened())).toBe(false);
      expect(ConfirmationDialog.isOpen(dialog.opened())).toBe(true);
      expect(ConfirmationDialog.isOpen(closed)).toBe(false);
      expect(ConfirmationDialog.isOpen(dialog.submitted())).toBe(true);
      expect(ConfirmationDialog.isOpen(dialog.cancel(dialog.opened()).confirmation)).toBe(false);
    }));

  test("確認中にだけ確定を受け、確定の内容は確認中の対象と下書きから作る", () =>
    onDialog((dialog) => {
      expect(dialog.confirmSubmitting(closed).seen).toEqual([]);
      expect(dialog.confirmSubmitting(dialog.submitted()).seen).toEqual([]);
      const confirmed = dialog.confirmSubmitting(dialog.opened());
      expect(confirmed.seen).toEqual(["対象/下書き"]);
      expect(ConfirmationDialog.isSubmitting(confirmed.confirmation)).toBe(true);
    }));

  test("確定の結果の下書きが、送信中の下書きになる", () =>
    onDialog((dialog) => {
      const sentDraft = dialog.confirmSubmitting(dialog.opened(), "確定で変えた").confirmation;
      expect(contextText(sentDraft)).toEqual(Option.some("対象/確定で変えた"));
      const revisedDraft = dialog.confirmRevising(dialog.opened(), {
        text: "見直しで変えた",
      }).confirmation;
      expect(contextText(revisedDraft)).toEqual(Option.some("対象/見直しで変えた"));
    }));

  test("下書きを直せるのは確認中だけで、確認の見直しは確認中のまま下書きを変える", () =>
    onDialog((dialog) => {
      const edited = dialog.reviseDraft(dialog.opened(), "!").confirmation;
      expect(contextText(edited)).toEqual(Option.some("対象/下書き!"));
      expect(dialog.reviseDraft(dialog.submitted(), "x").confirmation).toEqual(dialog.submitted());
      const revised = dialog.confirmRevising(dialog.opened(), { suffix: "?" }).confirmation;
      expect(contextText(revised)).toEqual(Option.some("対象/下書き?"));
      expect(ConfirmationDialog.isSubmitting(revised)).toBe(false);
      expect(ConfirmationDialog.isOpen(revised)).toBe(true);
    }));

  test("送信中は取消と閉じる要求を受けず、送信中として数える", () =>
    onDialog((dialog) => {
      expect(ConfirmationDialog.isSubmitting(dialog.submitted())).toBe(true);
      expect(dialog.cancel(dialog.submitted()).confirmation).toEqual(dialog.submitted());
      expect(ConfirmationDialog.isOpen(dialog.cancel(dialog.opened()).confirmation)).toBe(false);
    }));

  test("取消の後は閉じかけになり、対象と下書きは閉じる animation の間だけ残り、閉じ終わると消える", () =>
    onDialog((dialog) => {
      const closing = dialog.cancel(dialog.opened()).confirmation;
      expect(contextText(closing)).toEqual(Option.some("対象/下書き"));
      expect(ConfirmationDialog.isOpen(closing)).toBe(false);
      expect(dialog.confirmSubmitting(closing, "").confirmation).toEqual(closing);
      const done = dialog.settle(closing);
      expect(ConfirmationDialog.contextOf(done.confirmation)).toEqual(Option.none());
      expect(done.reports).toEqual([]);
    }));

  test("送信の結果で閉じる時は、閉じ始めに報告を 1 回だけ返し、閉じ終わるまで送信中として数える", () =>
    onDialog((dialog) => {
      const closing = dialog.closeThen(dialog.submitted(), returnFocusToOpener);
      expect(closing.reports).toEqual([REPORT]);
      expect(ConfirmationDialog.isSubmitting(closing.confirmation)).toBe(true);
      const done = dialog.settle(closing.confirmation);
      expect(done.reports).toEqual([]);
      expect(ConfirmationDialog.isSubmitting(done.confirmation)).toBe(false);
      expect(dialog.settle(done.confirmation).reports).toEqual([]);
    }));

  test("閉じる途中に開き直しても前の報告をもう一度返さず、新しい対象で確認中になる", () =>
    onDialog((dialog) => {
      const closing = dialog.closeThen(dialog.submitted(), returnFocusToOpener);
      const reopened = dialog.open(closing.confirmation, { target: "新しい対象", text: "" });
      expect(reopened.reports).toEqual([]);
      expect(closing.reports).toEqual([REPORT]);
      expect(contextText(reopened.confirmation)).toEqual(Option.some("新しい対象/"));
      expect(dialog.settle(reopened.confirmation).reports).toEqual([]);
    }));

  test("確認中か送信中の dialog への開く操作は何もしない", () =>
    onDialog((dialog) => {
      const again = { target: "別", text: "別" };
      expect(dialog.open(dialog.opened(), again).confirmation).toEqual(dialog.opened());
      expect(dialog.open(dialog.submitted(), again).confirmation).toEqual(dialog.submitted());
    }));

  test("送信中に確認へ戻せ、戻した確認では下書きを変えられる", () =>
    onDialog((dialog) => {
      const returned = dialog.returnToConfirming(dialog.submitted(), "+");
      expect(contextText(returned.confirmation)).toEqual(Option.some("対象/下書き+"));
      expect(ConfirmationDialog.isSubmitting(returned.confirmation)).toBe(false);
      expect(dialog.returnToConfirming(dialog.opened(), "x").confirmation).toEqual(dialog.opened());
    }));

  test("閉じる途中に開き直した後に前の閉じ終わりの知らせが届いても、確認中のまま新しい対象と下書きを保つ", () =>
    onDialog((dialog) => {
      const closing = dialog.cancel(dialog.opened()).confirmation;
      const reopened = dialog.open(closing, {
        target: "次の対象",
        text: "次の下書き",
      }).confirmation;
      const late = dialog.settle(reopened);
      expect(late.confirmation).toEqual(reopened);
      expect(late.commands).toEqual([]);
    }));

  test("送信中に閉じ終わりの知らせが届いても送信中のまま応答を待ち、応答で報告を返して閉じかけへ移り、閉じ終わると閉じた状態へ戻る", () =>
    onDialog((dialog) => {
      const failed = dialog.settle(dialog.submitted());
      expect(ConfirmationDialog.isSubmitting(failed.confirmation)).toBe(true);
      const closing = dialog.closeThen(failed.confirmation, returnFocusToOpener);
      expect(closing.reports).toEqual([REPORT]);
      expect(
        ConfirmationDialog.contextOf(dialog.settle(closing.confirmation).confirmation),
      ).toEqual(Option.none());
    }));

  test("送信中でなければ、結果で閉じる操作は何もしない", () =>
    onDialog((dialog) => {
      const refused = dialog.closeThen(dialog.opened(), returnFocusToOpener);
      expect(refused.confirmation).toEqual(dialog.opened());
      expect(refused.reports).toEqual([]);
      expect(dialog.closeQuietly(closed).confirmation).toEqual(closed);
    }));
});

describe("確認の dialog の操作は、受けない段階では何もしない", () => {
  type Dialog = Parameters<Parameters<typeof onDialog>[0]>[0];
  const stagesOn = (dialog: Dialog) => ({
    closed: () => closed,
    opened: dialog.opened,
    submitted: dialog.submitted,
    cancelled: () => dialog.cancel(dialog.opened()).confirmation,
    closingAfterSubmit: () =>
      dialog.closeThen(dialog.submitted(), returnFocusToOpener).confirmation,
  });
  type Stage = keyof ReturnType<typeof stagesOn>;
  const stageNames = ["closed", "opened", "submitted", "cancelled", "closingAfterSubmit"] as const;

  const expectUnchangedExcept = (
    dialog: Dialog,
    accepting: ReadonlyArray<Stage>,
    operate: (confirmation: Subject) => Subject,
  ) => {
    const stages = stagesOn(dialog);
    const refusing = stageNames.filter((name) => !accepting.includes(name));
    expect(refusing.length).toBeGreaterThan(0);
    for (const name of refusing) {
      expect(operate(stages[name]())).toEqual(stages[name]());
    }
  };

  test("開くのは閉じている段階と閉じかけの段階だけで、確認中と送信中は変わらない", () =>
    onDialog((dialog) => {
      const again = { target: "別", text: "別" };
      const accepting = ["closed", "cancelled", "closingAfterSubmit"] as const;
      expectUnchangedExcept(
        dialog,
        accepting,
        (confirmation) => dialog.open(confirmation, again).confirmation,
      );
      for (const name of accepting) {
        const reopened = dialog.open(stagesOn(dialog)[name](), again).confirmation;
        expect(contextText(reopened)).toEqual(Option.some("別/別"));
        expect(ConfirmationDialog.isOpen(reopened)).toBe(true);
        expect(ConfirmationDialog.isSubmitting(reopened)).toBe(false);
      }
    }));

  test("取消・確定・下書きの変更が動くのは確認中だけで、ほかの段階は変わらない", () =>
    onDialog((dialog) => {
      expectUnchangedExcept(
        dialog,
        ["opened"],
        (confirmation) => dialog.cancel(confirmation).confirmation,
      );
      expectUnchangedExcept(
        dialog,
        ["opened"],
        (confirmation) => dialog.confirmSubmitting(confirmation).confirmation,
      );
      expectUnchangedExcept(
        dialog,
        ["opened"],
        (confirmation) => dialog.reviseDraft(confirmation, "x").confirmation,
      );
    }));

  test("結果で閉じる・静かに閉じる・確認へ戻すが動くのは送信中だけで、ほかの段階は変わらず、報告も出ない", () =>
    onDialog((dialog) => {
      expectUnchangedExcept(
        dialog,
        ["submitted"],
        (confirmation) => dialog.closeThen(confirmation, returnFocusToOpener).confirmation,
      );
      expectUnchangedExcept(
        dialog,
        ["submitted"],
        (confirmation) => dialog.closeQuietly(confirmation).confirmation,
      );
      expectUnchangedExcept(
        dialog,
        ["submitted"],
        (confirmation) => dialog.returnToConfirming(confirmation, "x").confirmation,
      );
      for (const name of stageNames.filter((stage) => stage !== "submitted")) {
        expect(dialog.closeThen(stagesOn(dialog)[name](), returnFocusToOpener).reports).toEqual([]);
      }
    }));

  test("閉じ終わりの受け方は、閉じかけだけが閉じた状態へ移り、閉じている間と確認中と送信中は変わらない", () =>
    onDialog((dialog) => {
      const accepting = ["cancelled", "closingAfterSubmit"] as const;
      expectUnchangedExcept(
        dialog,
        accepting,
        (confirmation) => dialog.settle(confirmation).confirmation,
      );
      for (const name of accepting) {
        expect(dialog.settle(stagesOn(dialog)[name]()).confirmation).toEqual(closed);
      }
    }));

  test("送信中の間だけ、送った中身を使って次の値を作る", () =>
    onDialog((dialog) => {
      for (const name of stageNames) {
        const confirmation = stagesOn(dialog)[name]();
        const read = dialog.readSubmitting(confirmation);
        expect(read.seen).toEqual(name === "submitted" ? ["対象/下書き/送った"] : []);
        expect(read.confirmation).toEqual(confirmation);
      }
    }));
});

describe("確認の dialog が出す Command", () => {
  const commandsOf = (ids: ReadonlyArray<string>) => described(ids.map((id) => focusTarget(id)));

  test("開く・確定・確認へ戻すは、渡された Command を出し、渡さなければ何も出さない", () =>
    onDialog((dialog) => {
      expect(described(dialog.open(closed, OPENING, ["開く"]).commands)).toEqual(
        commandsOf(["開く"]),
      );
      expect(dialog.open(closed, OPENING).commands).toEqual([]);
      expect(described(dialog.confirmSubmitting(dialog.opened(), null, ["送る"]).commands)).toEqual(
        commandsOf(["送る"]),
      );
      expect(
        described(dialog.confirmRevising(dialog.opened(), { commandIds: ["見直す"] }).commands),
      ).toEqual(commandsOf(["見直す"]));
      expect(
        described(dialog.returnToConfirming(dialog.submitted(), "", ["戻す"]).commands),
      ).toEqual(commandsOf(["戻す"]));
      expect(dialog.returnToConfirming(dialog.submitted(), "").commands).toEqual([]);
    }));
});

describe("確認の dialog の Model", () => {
  const Model = ConfirmationDialog.Model({
    target: Schema.String,
    draft: Schema.Struct({ text: Schema.String }),
    submitted: Schema.Struct({ id: Schema.String }),
  });

  test("4 つの段階は、どれも Model の Schema で受かり、足りない field のある値は受からない", () =>
    onDialog((dialog) => {
      const stages = [
        closed,
        dialog.opened(),
        dialog.submitted(),
        dialog.cancel(dialog.opened()).confirmation,
        dialog.closeThen(dialog.submitted(), moveFocusTo("見出し")).confirmation,
      ];
      expect(stages.map((stage) => Schema.is(Model)(stage))).toEqual(stages.map(() => true));
      expect(Schema.is(Model)({ _tag: "Confirming", target: "対象" })).toBe(false);
      expect(Schema.is(Model)({ _tag: "Submitting", target: "対象", draft: { text: "" } })).toBe(
        false,
      );
      const closing = dialog.cancel(dialog.opened()).confirmation;
      expect(Schema.is(Model)({ ...closing, maybeSubmitted: "送った" })).toBe(false);
      expect(Schema.is(Model)({ ...closing, focusAfterClose: undefined })).toBe(false);
      expect(Schema.is(Model)({ _tag: "Closing", target: "対象", draft: { text: "" } })).toBe(
        false,
      );
    }));
});

describe("確認の dialog の view", () => {
  test("確認中は dialog を開いて閉じる button を使え、送信中は閉じる button が無効になり、閉じかけでは dialog が閉じる", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.expect(dialog).toBeAbsent();
        yield* play.click(press("開く"));
        yield* play.expect(HtmlLocator.role("dialog", { name: "確認" })).toExist();
        yield* play.expect(Locator.text("確認の説明")).toExist();
        yield* play.expect(Locator.text("対象/下書き")).toExist();
        yield* play.expect(press("閉じる")).toHaveAttributes(ENABLED);
        yield* play.click(press("送信"));
        yield* play.expect(press("閉じる")).toBeDisabled();
        yield* play.click(Locator.attr("data-dialog-backdrop"));
        yield* play.expect(dialog).toExist();
        yield* play.click(press("Opener に戻して終える"));
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });

  test("閉じる button は確認中なら取消になり、閉じる要求を親の message にして閉じかけへ移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.click(press("開く"));
        yield* play.click(press("閉じる"));
        yield* play.expect(dialog).toBeAbsent();
        expect(play.root.model()?.confirmation).toEqual({
          _tag: "Closing",
          target: "対象",
          draft: { text: "下書き" },
          maybeSubmitted: Option.none(),
          focusAfterClose: returnFocusToOpener,
        });
      }),
    );
  });
});

const HostMessage = UiSchema.TaggedEnum({
  PressedLeavePage: {},
  ReportedByPage: { report: Schema.String },
});

const Host = Html.component({
  name: "ConfirmationHost",
  model: Schema.Struct({ onPage: Schema.Boolean, reports: Schema.Array(Schema.String) }),
  message: HostMessage,
}).make({
  init: () => ({ onPage: true, reports: [] }),
  update: {
    PressedLeavePage: ($) => $.evolve({ onPage: false }),
    ReportedByPage: ($, { report }) => $.evolve({ reports: (reports) => [...reports, report] }),
  },
  view: (h, model) =>
    h.div.children(
      h.button.on("click", HostMessage.PressedLeavePage()).children("ページを離れる"),
      model.onPage &&
        Page(h, {
          key: "page",
          onEmit: { Reported: ({ report }) => HostMessage.ReportedByPage({ report }) },
        }),
    ),
});

const press = (label: string) => HtmlLocator.role("button", { name: label });
const dialogPortal = Locator.attr("data-dialog-portal");
const dialogBlocker = Locator.attr("data-dialog-blocker");
const dialog = HtmlLocator.role("dialog");
const heading = HtmlLocator.role("heading", { name: "見出し" });

describe("page を離れた時の確認の dialog", () => {
  test("開いている確認の dialog と、結果で閉じた直後の確認の dialog は、page を離れると portal も背景を押せなくする層も残さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const open = yield* HtmlPlay.make(Host, {});
        yield* open.click(press("開く"));
        yield* open.expect(dialog).toExist();
        yield* open.click(press("ページを離れる"));
        yield* open.expect(dialog).toBeAbsent();
        yield* open.expect(dialogPortal).toBeAbsent();
        yield* open.expect(dialogBlocker).toBeAbsent();

        const closing = yield* HtmlPlay.make(Host, {});
        yield* closing.click(press("開く"));
        yield* closing.click(press("送信"));
        yield* closing.click(press("Opener に戻して終える"));
        yield* closing.click(press("ページを離れる"));
        yield* closing.expect(dialogPortal).toBeAbsent();
        yield* closing.expect(dialogBlocker).toBeAbsent();

        const closedOnly = yield* HtmlPlay.make(Host, {});
        yield* closedOnly.expect(dialogPortal).toBeAbsent();
        yield* closedOnly.click(press("ページを離れる"));
        yield* closedOnly.expect(dialogPortal).toBeAbsent();
      }),
    );
  });

  test("結果で閉じた確認の dialog の報告は、閉じ終わる前に page を離れても親に届いている", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(press("開く"));
        yield* play.click(press("送信"));
        yield* play.click(press("見出しへ移して終える"));
        yield* play.click(press("ページを離れる"));
        expect(play.root.model()?.reports).toEqual([REPORT]);
      }),
    );
  });

  test("取消で閉じた確認の dialog、送信中のままの確認の dialog、開かなかった page は、page を離れても親へ報告を届けない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const cancelled = yield* HtmlPlay.make(Host, {});
        yield* cancelled.click(press("開く"));
        yield* cancelled.click(press("取消"));
        yield* cancelled.click(press("ページを離れる"));
        expect(cancelled.root.model()?.reports).toEqual([]);

        const submittedOnly = yield* HtmlPlay.make(Host, {});
        yield* submittedOnly.click(press("開く"));
        yield* submittedOnly.click(press("送信"));
        yield* submittedOnly.click(press("ページを離れる"));
        expect(submittedOnly.root.model()?.reports).toEqual([]);

        const never = yield* HtmlPlay.make(Host, {});
        yield* never.click(press("ページを離れる"));
        expect(never.root.model()?.reports).toEqual([]);
      }),
    );
  });
});

describe("閉じ終わりの focus の行き先", () => {
  test("閉じ終わりに閉じた状態へ移る時は、moveFocusTo なら focusTarget の Command を 1 つだけ出し、returnFocusToOpener なら出さない", () =>
    onDialog((dialog) => {
      const closingWith = (focusAfterClose: FocusAfterClose) =>
        dialog.closeThen(dialog.submitted(), focusAfterClose).confirmation;
      const opener = dialog.settle(closingWith(returnFocusToOpener));
      const focusing = dialog.settle(closingWith(moveFocusTo(FOCUS_TARGET_ID)));
      expect(described(opener.commands)).toEqual([]);
      expect(described(focusing.commands)).toEqual(described([focusTarget(FOCUS_TARGET_ID)]));
      expect(focusing.commands).toHaveLength(1);
      expect(focusing.confirmation).toEqual(opener.confirmation);
    }));

  test("moveFocusTo で閉じると、閉じ終わりの時に行き先の見出しへ focus を移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.click(press("開く"));
        yield* play.click(press("送信"));
        yield* play.click(press("見出しへ移して終える"));
        yield* play.expect(heading).toBeFocused(false);
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused();
        expect(play.root.emitted).toEqual([PageEvents.Reported({ report: REPORT })]);
      }),
    );
  });

  test("returnFocusToOpener で閉じると、閉じ終わりに見出しへ focus を移さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.click(press("開く"));
        yield* play.click(press("送信"));
        yield* play.click(press("Opener に戻して終える"));
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
      }),
    );
  });

  test("取消で閉じた時は、行き先を探さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.click(press("開く"));
        yield* play.click(press("取消"));
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("行き先の見出しが無くても、閉じ終わりの focus の Command は失敗せず、閉じた状態へ移る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Page, {});
        yield* play.click(press("開く"));
        yield* play.click(press("送信"));
        yield* play.click(press("無い要素へ移して終える"));
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
        expect(play.root.model()?.confirmation).toEqual({ _tag: "Closed" });
      }),
    );
  });
});
