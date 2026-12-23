import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "./enabled";
import { type Confirmation, ConfirmationDialog, revise, submit } from "../ui/confirmation-dialog";
import { type FocusAfterClose, moveFocusTo, returnFocusToOpener } from "../ui/focus-after-close";
import { asFocusTarget, focusTarget } from "../ui/focus-target";
import { runOnTestHost } from "./effect-ui-runners";

type Target = string;
type Draft = Readonly<{ text: string }>;
type Submitted = Readonly<{ id: string }>;
type Subject = Confirmation<Target, Draft, Submitted>;

const initialSubject = (): Subject => ConfirmationDialog.init;

const closed = initialSubject();

const opened = (): Subject =>
  ConfirmationDialog.open(closed, { target: "対象", draft: { text: "下書き" } }).confirmation;

const submitted = (): Subject =>
  ConfirmationDialog.confirm(opened(), ({ draft }) =>
    submit({ draft, submitted: { id: "送った" }, commands: [] }),
  ).confirmation;

const contextText = (confirmation: Subject) =>
  Option.map(
    ConfirmationDialog.contextOf(confirmation),
    ({ target, draft }) => `${target}/${draft.text}`,
  );

const settled = (confirmation: Subject) => ConfirmationDialog.settle(confirmation);

describe("確認の dialog の 4 つの状態", () => {
  test("閉じている間は対象も下書きも無く、開くと確認中になる", () => {
    expect(ConfirmationDialog.contextOf(closed)).toEqual(Option.none());
    expect(contextText(opened())).toEqual(Option.some("対象/下書き"));
    expect(ConfirmationDialog.isSubmitting(opened())).toBe(false);
    expect(ConfirmationDialog.isOpen(opened())).toBe(true);
    expect(ConfirmationDialog.isOpen(closed)).toBe(false);
    expect(ConfirmationDialog.isOpen(submitted())).toBe(true);
    expect(ConfirmationDialog.isOpen(ConfirmationDialog.cancel(opened()).confirmation)).toBe(false);
  });

  test("確認中にだけ確定を受け、確定の内容は確認中の対象と下書きから作る", () => {
    const seen: Array<string> = [];
    const confirmWith = (confirmation: Subject) =>
      ConfirmationDialog.confirm(confirmation, ({ target, draft }) => {
        seen.push(`${target}/${draft.text}`);
        return submit({ draft, submitted: { id: "送った" }, commands: [] });
      });
    confirmWith(closed);
    confirmWith(submitted());
    expect(seen).toEqual([]);
    const confirmed = confirmWith(opened());
    expect(seen).toEqual(["対象/下書き"]);
    expect(ConfirmationDialog.isSubmitting(confirmed.confirmation)).toBe(true);
  });

  test("確定の結果の下書きが、送信中の下書きになる", () => {
    const sentDraft = ConfirmationDialog.confirm(opened(), () =>
      submit({ draft: { text: "確定で変えた" }, submitted: { id: "送った" }, commands: [] }),
    ).confirmation;
    expect(contextText(sentDraft)).toEqual(Option.some("対象/確定で変えた"));
    const revisedDraft = ConfirmationDialog.confirm(opened(), () =>
      revise({ draft: { text: "見直しで変えた" }, commands: [] }),
    ).confirmation;
    expect(contextText(revisedDraft)).toEqual(Option.some("対象/見直しで変えた"));
  });

  test("下書きを直せるのは確認中だけで、確認の見直しは確認中のまま下書きを変える", () => {
    const edited = ConfirmationDialog.reviseDraft(opened(), (draft) => ({
      text: `${draft.text}!`,
    })).confirmation;
    expect(contextText(edited)).toEqual(Option.some("対象/下書き!"));
    expect(ConfirmationDialog.reviseDraft(submitted(), () => ({ text: "x" })).confirmation).toEqual(
      submitted(),
    );
    const revised = ConfirmationDialog.confirm(opened(), ({ draft }) =>
      revise({ draft: { text: `${draft.text}?` }, commands: [] }),
    ).confirmation;
    expect(contextText(revised)).toEqual(Option.some("対象/下書き?"));
    expect(ConfirmationDialog.isSubmitting(revised)).toBe(false);
    expect(ConfirmationDialog.isOpen(revised)).toBe(true);
  });

  test("送信中は取消と閉じる要求を受けず、送信中として数える", () => {
    expect(ConfirmationDialog.isSubmitting(submitted())).toBe(true);
    expect(ConfirmationDialog.cancel(submitted()).confirmation).toEqual(submitted());
    expect(ConfirmationDialog.isOpen(ConfirmationDialog.cancel(opened()).confirmation)).toBe(false);
  });

  test("取消の後は閉じかけになり、対象と下書きは閉じる animation の間だけ残り、閉じ終わると消える", () => {
    const closing = ConfirmationDialog.cancel(opened()).confirmation;
    expect(contextText(closing)).toEqual(Option.some("対象/下書き"));
    expect(ConfirmationDialog.isOpen(closing)).toBe(false);
    expect(
      ConfirmationDialog.confirm(closing, () =>
        submit({ draft: { text: "" }, submitted: { id: "" }, commands: [] }),
      ).confirmation,
    ).toEqual(closing);
    const done = settled(closing);
    expect(ConfirmationDialog.contextOf(done.confirmation)).toEqual(Option.none());
    expect(done.reports).toEqual([]);
  });

  test("送信の結果で閉じる時は、閉じ始めに報告を 1 回だけ返し、閉じ終わるまで送信中として数える", () => {
    const closing = ConfirmationDialog.closeThen(submitted(), "報告", returnFocusToOpener);
    expect(closing.reports).toEqual(["報告"]);
    expect(ConfirmationDialog.isSubmitting(closing.confirmation)).toBe(true);
    const done = settled(closing.confirmation);
    expect(done.reports).toEqual([]);
    expect(ConfirmationDialog.isSubmitting(done.confirmation)).toBe(false);
    expect(settled(done.confirmation).reports).toEqual([]);
  });

  test("閉じる途中に開き直しても前の報告をもう一度返さず、新しい対象で確認中になる", () => {
    const closing = ConfirmationDialog.closeThen(submitted(), "報告", returnFocusToOpener);
    const reopened = ConfirmationDialog.open(closing.confirmation, {
      target: "新しい対象",
      draft: { text: "" },
    });
    expect(reopened.reports).toEqual([]);
    expect(closing.reports).toEqual(["報告"]);
    expect(contextText(reopened.confirmation)).toEqual(Option.some("新しい対象/"));
    expect(settled(reopened.confirmation).reports).toEqual([]);
  });

  test("確認中か送信中の dialog への開く操作は何もしない", () => {
    const again = { target: "別", draft: { text: "別" } };
    expect(ConfirmationDialog.open(opened(), again).confirmation).toEqual(opened());
    expect(ConfirmationDialog.open(submitted(), again).confirmation).toEqual(submitted());
  });

  test("送信中に確認へ戻せ、戻した確認では下書きを変えられる", () => {
    const returned = ConfirmationDialog.returnToConfirming(submitted(), (draft) => ({
      text: `${draft.text}+`,
    }));
    expect(contextText(returned.confirmation)).toEqual(Option.some("対象/下書き+"));
    expect(ConfirmationDialog.isSubmitting(returned.confirmation)).toBe(false);
    expect(
      ConfirmationDialog.returnToConfirming(opened(), () => ({ text: "x" })).confirmation,
    ).toEqual(opened());
  });

  test("閉じる途中に開き直した後に前の閉じ終わりの知らせが届いても、確認中のまま新しい対象と下書きを保つ", () => {
    const closing = ConfirmationDialog.cancel(opened()).confirmation;
    const reopened = ConfirmationDialog.open(closing, {
      target: "次の対象",
      draft: { text: "次の下書き" },
    }).confirmation;
    const late = settled(reopened);
    expect(late.confirmation).toEqual(reopened);
    expect(late.commands).toEqual([]);
  });

  test("送信中に閉じ終わりの知らせが届いても送信中のまま応答を待ち、応答で報告を返して閉じかけへ移り、閉じ終わると閉じた状態へ戻る", () => {
    const failed = settled(submitted());
    expect(ConfirmationDialog.isSubmitting(failed.confirmation)).toBe(true);
    const closing = ConfirmationDialog.closeThen(failed.confirmation, "報告", returnFocusToOpener);
    expect(closing.reports).toEqual(["報告"]);
    expect(ConfirmationDialog.contextOf(settled(closing.confirmation).confirmation)).toEqual(
      Option.none(),
    );
  });

  test("送信中でなければ、結果で閉じる操作は何もしない", () => {
    expect(
      ConfirmationDialog.closeThen(opened(), "報告", returnFocusToOpener).confirmation,
    ).toEqual(opened());
    expect(ConfirmationDialog.closeThen(opened(), "報告", returnFocusToOpener).reports).toEqual([]);
    expect(ConfirmationDialog.closeQuietly(closed).confirmation).toEqual(closed);
  });
});

describe("確認の dialog の操作は、受けない段階では何もしない", () => {
  const cancelled = (): Subject => ConfirmationDialog.cancel(opened()).confirmation;
  const closingAfterSubmit = (): Subject =>
    ConfirmationDialog.closeThen(submitted(), "報告", returnFocusToOpener).confirmation;
  const stages = { closed: () => closed, opened, submitted, cancelled, closingAfterSubmit };
  const stageNames = ["closed", "opened", "submitted", "cancelled", "closingAfterSubmit"] as const;

  const expectUnchangedExcept = (
    accepting: ReadonlyArray<keyof typeof stages>,
    operate: (confirmation: Subject) => Subject,
  ) => {
    const refusing = stageNames.filter((name) => !accepting.includes(name));
    expect(refusing.length).toBeGreaterThan(0);
    for (const name of refusing) {
      expect(operate(stages[name]())).toEqual(stages[name]());
    }
  };

  test("開くのは閉じている段階と閉じかけの段階だけで、確認中と送信中は変わらない", () => {
    const again = { target: "別", draft: { text: "別" } };
    const accepting = ["closed", "cancelled", "closingAfterSubmit"] as const;
    expectUnchangedExcept(
      accepting,
      (confirmation) => ConfirmationDialog.open(confirmation, again).confirmation,
    );
    for (const name of accepting) {
      const reopened = ConfirmationDialog.open(stages[name](), again).confirmation;
      expect(contextText(reopened)).toEqual(Option.some("別/別"));
      expect(ConfirmationDialog.isOpen(reopened)).toBe(true);
      expect(ConfirmationDialog.isSubmitting(reopened)).toBe(false);
    }
  });

  test("取消・確定・下書きの変更が動くのは確認中だけで、ほかの段階は変わらない", () => {
    expectUnchangedExcept(
      ["opened"],
      (confirmation) => ConfirmationDialog.cancel(confirmation).confirmation,
    );
    expectUnchangedExcept(
      ["opened"],
      (confirmation) =>
        ConfirmationDialog.confirm(confirmation, ({ draft }) =>
          submit({ draft, submitted: { id: "x" }, commands: [] }),
        ).confirmation,
    );
    expectUnchangedExcept(
      ["opened"],
      (confirmation) =>
        ConfirmationDialog.reviseDraft(confirmation, () => ({ text: "x" })).confirmation,
    );
  });

  test("結果で閉じる・静かに閉じる・確認へ戻すが動くのは送信中だけで、ほかの段階は変わらず、報告も出ない", () => {
    expectUnchangedExcept(
      ["submitted"],
      (confirmation) =>
        ConfirmationDialog.closeThen(confirmation, "報告", returnFocusToOpener).confirmation,
    );
    expectUnchangedExcept(
      ["submitted"],
      (confirmation) => ConfirmationDialog.closeQuietly(confirmation).confirmation,
    );
    expectUnchangedExcept(
      ["submitted"],
      (confirmation) =>
        ConfirmationDialog.returnToConfirming(confirmation, () => ({ text: "x" })).confirmation,
    );
    for (const name of stageNames.filter((stage) => stage !== "submitted")) {
      expect(
        ConfirmationDialog.closeThen(stages[name](), "報告", returnFocusToOpener).reports,
      ).toEqual([]);
    }
  });

  test("閉じ終わりの受け方は、閉じかけだけが閉じた状態へ移り、閉じている間と確認中と送信中は変わらない", () => {
    const accepting = ["cancelled", "closingAfterSubmit"] as const;
    expectUnchangedExcept(accepting, (confirmation) => settled(confirmation).confirmation);
    for (const name of accepting) {
      expect(settled(stages[name]()).confirmation).toEqual(closed);
    }
  });

  test("送信中の間だけ、送った中身を使って次の値を作る", () => {
    for (const name of stageNames) {
      const result = ConfirmationDialog.whileSubmitting(
        stages[name](),
        ({ target, draft, submitted: sent }) => `${target}/${draft.text}/${sent.id}`,
      );
      expect(result).toEqual(
        name === "submitted" ? Option.some("対象/下書き/送った") : Option.none(),
      );
    }
  });
});

describe("確認の dialog が出す Command", () => {
  const opening = { target: "対象", draft: { text: "下書き" } };

  test("開く・確定・確認へ戻すは、渡された Command を出し、渡さなければ何も出さない", () => {
    expect(ConfirmationDialog.open(closed, { ...opening, commands: ["開く"] }).commands).toEqual([
      "開く",
    ]);
    expect(ConfirmationDialog.open(closed, opening).commands).toEqual([]);
    expect(
      ConfirmationDialog.confirm(opened(), ({ draft }) =>
        submit({ draft, submitted: { id: "x" }, commands: ["送る"] }),
      ).commands,
    ).toEqual(["送る"]);
    expect(
      ConfirmationDialog.confirm(opened(), ({ draft }) => revise({ draft, commands: ["見直す"] }))
        .commands,
    ).toEqual(["見直す"]);
    expect(
      ConfirmationDialog.returnToConfirming(submitted(), (draft) => draft, ["戻す"]).commands,
    ).toEqual(["戻す"]);
    expect(ConfirmationDialog.returnToConfirming(submitted(), (draft) => draft).commands).toEqual(
      [],
    );
  });
});

describe("確認の dialog の Model", () => {
  const Model = ConfirmationDialog.Model({
    target: Schema.String,
    draft: Schema.Struct({ text: Schema.String }),
    submitted: Schema.Struct({ id: Schema.String }),
  });

  test("4 つの段階は、どれも Model の Schema で受かり、足りない field のある値は受からない", () => {
    const stages = [
      closed,
      opened(),
      submitted(),
      ConfirmationDialog.cancel(opened()).confirmation,
      ConfirmationDialog.closeThen(submitted(), "報告", moveFocusTo("見出し")).confirmation,
    ];
    expect(stages.map((stage) => Schema.is(Model)(stage))).toEqual(stages.map(() => true));
    expect(Schema.is(Model)({ _tag: "Confirming", target: "対象" })).toBe(false);
    expect(Schema.is(Model)({ _tag: "Submitting", target: "対象", draft: { text: "" } })).toBe(
      false,
    );
    const closing = ConfirmationDialog.cancel(opened()).confirmation;
    expect(Schema.is(Model)({ ...closing, maybeSubmitted: "送った" })).toBe(false);
    expect(Schema.is(Model)({ ...closing, focusAfterClose: undefined })).toBe(false);
    expect(Schema.is(Model)({ _tag: "Closing", target: "対象", draft: { text: "" } })).toBe(false);
  });
});

const FOCUS_TARGET_ID = "focus-target";

const PageMessage = UiSchema.TaggedEnum({
  PressedOpen: {},
  PressedCancel: {},
  RequestedCloseConfirmation: {},
  SettledConfirmationClose: {},
  PressedSubmit: {},
  PressedFinishReturningToOpener: {},
  PressedFinishMovingFocus: {},
  PressedFinishMovingFocusToMissing: {},
  PressedFinishQuietly: {},
});

const PageEvents = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

const PageModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({
    target: Schema.String,
    draft: Schema.Struct({ text: Schema.String }),
    submitted: Schema.Struct({ id: Schema.String }),
  }),
});

const REPORT = "報告";

const closedWithReport = (confirmation: Subject, focusAfterClose: FocusAfterClose) =>
  ConfirmationDialog.closeThen(confirmation, REPORT, focusAfterClose);

const reportedEvent = (report: string) => PageEvents.Reported({ report });

const Page = Html.component({
  name: "ConfirmationPage",
  model: PageModel,
  message: PageMessage,
  events: PageEvents,
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  update: {
    PressedOpen: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.open($.model.confirmation, {
          target: "対象",
          draft: { text: "下書き" },
        }),
        (confirmation) => $.evolve({ confirmation }),
      ),
    PressedCancel: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    RequestedCloseConfirmation: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SettledConfirmationClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.settle($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    PressedSubmit: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.confirm($.model.confirmation, ({ draft }) =>
          submit({ draft, submitted: { id: "送った" }, commands: [] }),
        ),
        (confirmation) => $.evolve({ confirmation }),
      ),
    PressedFinishReturningToOpener: ($) =>
      ConfirmationDialog.stepped(
        closedWithReport($.model.confirmation, returnFocusToOpener),
        (confirmation) => $.evolve({ confirmation }),
        reportedEvent,
      ),
    PressedFinishMovingFocus: ($) =>
      ConfirmationDialog.stepped(
        closedWithReport($.model.confirmation, moveFocusTo(FOCUS_TARGET_ID)),
        (confirmation) => $.evolve({ confirmation }),
        reportedEvent,
      ),
    PressedFinishMovingFocusToMissing: ($) =>
      ConfirmationDialog.stepped(
        closedWithReport($.model.confirmation, moveFocusTo("missing")),
        (confirmation) => $.evolve({ confirmation }),
        reportedEvent,
      ),
    PressedFinishQuietly: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeQuietly($.model.confirmation),
        (confirmation) => $.evolve({ confirmation }),
      ),
  },
  view: (h, model) =>
    h.div.children(
      asFocusTarget(h.h1, FOCUS_TARGET_ID).children("見出し"),
      [
        { label: "開く", message: PageMessage.PressedOpen() },
        { label: "取消", message: PageMessage.PressedCancel() },
        { label: "送信", message: PageMessage.PressedSubmit() },
        { label: "Opener に戻して終える", message: PageMessage.PressedFinishReturningToOpener() },
        { label: "見出しへ移して終える", message: PageMessage.PressedFinishMovingFocus() },
        {
          label: "無い要素へ移して終える",
          message: PageMessage.PressedFinishMovingFocusToMissing(),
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
        onRequestClose: PageMessage.RequestedCloseConfirmation(),
        onClosed: PageMessage.SettledConfirmationClose(),
      }),
    ),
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
        expect(play.root.model()?.confirmation).toEqual(
          ConfirmationDialog.cancel(
            ConfirmationDialog.open(closed, { target: "対象", draft: { text: "下書き" } })
              .confirmation,
          ).confirmation,
        );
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

const closingWith = (focusAfterClose: FocusAfterClose) =>
  closedWithReport(submitted(), focusAfterClose).confirmation;

describe("閉じ終わりの focus の行き先", () => {
  test("閉じ終わりに閉じた状態へ移る時は、moveFocusTo なら focusTarget の Command を 1 つだけ出し、returnFocusToOpener なら出さない", () => {
    const opener = settled(closingWith(returnFocusToOpener));
    const focusing = settled(closingWith(moveFocusTo(FOCUS_TARGET_ID)));
    const described = (commands: typeof focusing.commands) =>
      commands.map(({ name, args }) => ({ name, args: JSON.stringify(args) }));
    expect(described(opener.commands)).toEqual([]);
    expect(described(focusing.commands)).toEqual(described([focusTarget(FOCUS_TARGET_ID)]));
    expect(focusing.commands).toHaveLength(1);
    expect(focusing.confirmation).toEqual(opener.confirmation);
  });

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
