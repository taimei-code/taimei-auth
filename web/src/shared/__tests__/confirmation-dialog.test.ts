import { describe, expect } from "bun:test";
import { Deferred, Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { fieldRef, focusField } from "../focus-field";
import { ConfirmationDialog, revise, submit } from "../ui/confirmation-dialog";
import { dialogFooterView } from "../ui/dialog-view";
import { moveFocusTo, returnFocusToOpener } from "../ui/focus-after-close";
import { asFocusTarget } from "../ui/focus-target";
import { dispatchToMounted } from "./mounted-component";
import { button, it, passes, screenOf, wire } from "./screen";

const NOTE_ID = "note";
const HEADING_ID = "heading";
const ASKED = "理由が要ります";

const DIALOG = HtmlLocator.role("dialog", { name: "削除の確認" });
const CLOSE = button("閉じる");
const BACKDROP = Locator.attr("data-dialog-backdrop");
const DISABLED_ELEMENT = Locator.attr("disabled", "");
const submittingIs = (value: boolean) => Locator.attr("data-submitting", String(value));
const NOTE = HtmlLocator.label("理由");
const CONFIRM = button("削除する");
const HEADING = HtmlLocator.role("heading", { name: "一覧" });
const OPEN_FIRST = button("甲を削除");
const OPEN_SECOND = button("乙を削除");
const targetText = (target: string) => Locator.text(`対象: ${target}`);

const Answer = Schema.Literals(["done", "gone", "lost", "quiet", "failed"]);
type Answer = typeof Answer.Type;

const Message = UiSchema.TaggedEnum({
  ...ConfirmationDialog.closeMessages,
  ClickedOpen: { target: Schema.String },
  TypedNote: { value: Schema.String },
  ClickedConfirm: {},
  Answered: { answer: Answer },
});

const Events = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

const reported = (report: string) => Events.Reported({ report });

class Send extends Command.Service<Send>()("shared/test/Send", {
  args: { sent: Schema.String },
  success: Message,
}) {}

const Page = Html.component({
  name: "ConfirmationPage",
  model: Schema.Struct({
    heading: Schema.String,
    confirmation: ConfirmationDialog.Model({
      target: Schema.String,
      draft: Schema.String,
      submitted: Schema.String,
    }),
  }),
  message: Message,
  events: Events,
}).make({
  init: () => ({ heading: "一覧", confirmation: ConfirmationDialog.init }),
  update: {
    ...ConfirmationDialog.closeHandlers,
    ClickedOpen: ($, { target }) =>
      ConfirmationDialog.open($, { target, draft: "", commands: [focusField(NOTE_ID)] }),
    TypedNote: ($, { value }) => ConfirmationDialog.reviseDraft($, () => value),
    ClickedConfirm: ($) =>
      ConfirmationDialog.confirm($, ({ target, draft }) =>
        draft === ""
          ? revise({ draft: ASKED, commands: [focusField(NOTE_ID)] })
          : submit({
              draft,
              submitted: `${target}:${draft}`,
              commands: [Send.make({ sent: `${target}:${draft}` })],
            }),
      ),
    Answered: ($, { answer }) => {
      switch (answer) {
        case "done":
          return ConfirmationDialog.whileSubmitting($, ({ submitted }) =>
            ConfirmationDialog.closeThen($, reported(submitted), returnFocusToOpener),
          );
        case "gone":
          return ConfirmationDialog.closeThen($, reported(answer), moveFocusTo(HEADING_ID));
        case "lost":
          return ConfirmationDialog.closeThen($, reported(answer), moveFocusTo("nowhere"));
        case "quiet":
          return ConfirmationDialog.closeQuietly($);
        case "failed":
          return ConfirmationDialog.returnToConfirming($, (draft) => `${draft}?`, [
            focusField(NOTE_ID),
          ]);
      }
    },
  },
  view: (h, { heading, confirmation }) =>
    h.div.children(
      asFocusTarget(h.h1, HEADING_ID).children(heading),
      h.p.attr("data-submitting", String(ConfirmationDialog.isSubmitting(confirmation))),
      ["甲", "乙"].map((target) =>
        h.button.on("click", Message.ClickedOpen({ target })).children(`${target}を削除`),
      ),
      ConfirmationDialog.view(h, confirmation, {
        key: "confirmation",
        title: "削除の確認",
        description: "戻せません",
        body: Option.toArray(ConfirmationDialog.contextOf(confirmation)).flatMap(
          ({ target, draft }) => [
            h.p.children(`対象: ${target}`),
            h.button.attr("type", "button").children("詳しく"),
            h.input
              .id(NOTE_ID)
              .ref(fieldRef(NOTE_ID))
              .attr("aria-label", "理由")
              .value(draft)
              .on("input", ({ value }) => Message.TypedNote({ value })),
            dialogFooterView(h, [
              h.button.on("click", Message.ClickedConfirm()).children("削除する"),
            ]),
          ],
        ),
      }),
    ),
});

const Root = Html.component({
  name: "ConfirmationRoot",
  props: Schema.Struct({ onPage: Schema.Boolean }),
  model: Schema.Null,
  message: Events,
  events: Events,
}).make({
  init: () => null,
  update: { Reported: ($, event) => $.emit(event) },
  view: (h) =>
    h.div.children(
      h.props.onPage && Page(h, { key: "page", onEmit: { Reported: (event) => event } }),
    ),
});

const openPage = Effect.fnUntraced(function* () {
  const sent: Array<string> = [];
  const waiting: Array<Deferred.Deferred<Answer>> = [];
  const send = Send.toLayer((args) =>
    Effect.gen(function* () {
      sent.push(args.sent);
      const reply = yield* Deferred.make<Answer>();
      waiting.push(reply);
      return Message.Answered({ answer: yield* Deferred.await(reply) });
    }),
  );
  const play = yield* HtmlPlay.make(Root.pipe(Component.provide(send)), { onPage: true });
  const screen = yield* screenOf(Effect.succeed(play), wire({}));
  const dialogReceives = (message: unknown) =>
    Effect.andThen(dispatchToMounted(play.root, "Dialog", message), passes(0));
  return {
    ...screen,
    sent,
    pressEscape: dialogReceives({ _tag: "PressedEscape" }),
    pressOutside: dialogReceives({ _tag: "PressedOutside", pointerType: "mouse" }),
    open: (opener: Locator.Locator = OPEN_FIRST) =>
      Effect.andThen(screen.ui.click(opener), dialogReceives({ _tag: "ShowedPortal" })),
    answer: (answer: Answer) =>
      Effect.suspend(() => {
        const next = waiting.shift();
        if (next === undefined) {
          throw new Error("答えを待っている送信が無い");
        }
        return Effect.andThen(Deferred.succeed(next, answer), passes(0));
      }),
  };
});

const submitting = Effect.fnUntraced(function* () {
  const page = yield* openPage();
  yield* page.open();
  yield* page.ui.type(NOTE, "理由");
  yield* page.ui.click(CONFIRM);
  return page;
});

describe("確認の dialog を開く", () => {
  it("開くまで何も出さず、開くと題と説明を持つ modal に対象を出し、指定の欄に focus を置く", function* () {
    const { ui, open } = yield* openPage();
    yield* ui.misses(HtmlLocator.role("dialog"), BACKDROP);
    yield* ui.sees(submittingIs(false));
    yield* open();
    yield* ui.sees(HEADING, submittingIs(false));
    yield* ui.expect(DIALOG).toHaveAttributes({ "aria-modal": "true", "aria-describedby": /.+/ });
    yield* ui.sees(
      Locator.inside(DIALOG, Locator.text("戻せません")),
      Locator.inside(DIALOG, targetText("甲")),
      Locator.inside(DIALOG, CONFIRM),
      Locator.inside(Locator.className("contents"), DIALOG),
    );
    yield* ui.expect(NOTE).toBeFocused();
    yield* ui.enabled(CLOSE);
  });

  it("開いている間に別の対象を開く操作をしても、対象も下書きも変えない", function* () {
    const { ui, open } = yield* openPage();
    yield* open();
    yield* ui.type(NOTE, "理由");
    yield* ui.click(OPEN_SECOND);
    yield* ui.sees(targetText("甲"));
    yield* ui.expect(NOTE).toHaveValue("理由");
  });

  it("下書きが空のまま確定すると、送らずに下書きを直して欄へ focus を戻し、閉じられるままにする", function* () {
    const { ui, open, sent } = yield* openPage();
    yield* open();
    yield* ui.click(CONFIRM);
    yield* ui.expect(NOTE).toHaveValue(ASKED);
    yield* ui.expect(NOTE).toBeFocused();
    yield* ui.enabled(CLOSE);
    expect(sent).toEqual([]);
  });
});

type ConfirmationPage = Effect.Success<ReturnType<typeof openPage>>;

describe("確認の dialog の取消", () => {
  it.each([
    ["閉じる button", (page: ConfirmationPage) => page.ui.click(CLOSE)],
    ["背景の press", (page: ConfirmationPage) => page.pressOutside],
    ["Escape", (page: ConfirmationPage) => page.pressEscape],
  ])(
    "%sで取り消すと、閉じる間は内容を残し、終わると消して、何も送らず知らせず、下書きを持ち越さない",
    function* ([, cancel]) {
      const page = yield* openPage();
      const { ui, open, sent, emitted } = page;
      yield* open();
      yield* ui.type(NOTE, "理由");
      yield* cancel(page);
      yield* ui.misses(DIALOG, DISABLED_ELEMENT);
      yield* ui.sees(targetText("甲"), submittingIs(false));
      yield* ui.finishClosingDialog;
      yield* ui.misses(targetText("甲"), BACKDROP);
      yield* ui.expect(HEADING).toBeFocused(false);
      expect([sent, emitted]).toEqual([[], []]);
      yield* open();
      yield* ui.expect(NOTE).toHaveValue("");
    },
  );

  it.each([
    ["取消", CLOSE],
    ["成功", undefined],
  ])(
    "%sで閉じる途中に開き直すと新しい対象の確認になり、前の閉じ終わりが届いても閉じず、知らせも増やさない",
    function* ([, cancel]) {
      const page = yield* submitting();
      yield* cancel === undefined
        ? page.answer("done")
        : Effect.andThen(page.answer("failed"), page.ui.click(cancel));
      const before = [...page.emitted];
      yield* page.ui.click(OPEN_SECOND);
      yield* page.ui.finishClosingDialog;
      yield* page.ui.sees(DIALOG, targetText("乙"));
      yield* page.ui.expect(NOTE).toHaveValue("");
      yield* page.ui.enabled(CLOSE);
      expect(page.emitted).toEqual(before);
    },
  );
});

describe("確認の dialog の送信中", () => {
  it("続けて 2 回確定しても 1 回だけ送り、閉じる操作と開く操作と入力を受けない", function* () {
    const { ui, open, sent, pressEscape, pressOutside } = yield* openPage();
    yield* open();
    yield* ui.type(NOTE, "理由");
    yield* ui.clickTwiceAtOnce(CONFIRM);
    yield* ui.expect(CLOSE).toBeDisabled();
    yield* ui.sees(submittingIs(true));
    yield* pressOutside;
    yield* pressEscape;
    yield* ui.click(OPEN_SECOND);
    yield* ui.type(NOTE, "送った後の入力");
    yield* ui.sees(DIALOG, targetText("甲"));
    yield* ui.expect(NOTE).toHaveValue("理由");
    expect(sent).toEqual(["甲:理由"]);
  });

  it("失敗の答えでは確認に戻し、下書きを直して欄へ focus を移し、もう一度送れる", function* () {
    const { ui, answer, sent, emitted } = yield* submitting();
    yield* answer("failed");
    yield* ui.sees(DIALOG);
    yield* ui.expect(NOTE).toHaveValue("理由?");
    yield* ui.expect(NOTE).toBeFocused();
    yield* ui.enabled(CLOSE);
    yield* ui.click(CONFIRM);
    expect(sent).toEqual(["甲:理由", "甲:理由?"]);
    expect(emitted).toEqual([]);
  });
});

describe("確認の dialog を結果で閉じる", () => {
  it("成功の答えで閉じ始めに 1 回だけ知らせ、閉じ終わるまで閉じる button を止め、見出しへは focus を移さない", function* () {
    const { ui, answer, emitted } = yield* submitting();
    yield* answer("done");
    yield* ui.misses(DIALOG);
    yield* ui.sees(DISABLED_ELEMENT, submittingIs(true), HEADING);
    expect(emitted).toEqual([reported("甲:理由")]);
    yield* ui.finishClosingDialog;
    yield* ui.misses(targetText("甲"), submittingIs(true));
    yield* ui.expect(HEADING).toBeFocused(false);
    expect(emitted).toEqual([reported("甲:理由")]);
  });

  it("行き先を指定した結果では、閉じ終わってから見出しへ focus を移し、次に取り消した時へは持ち越さない", function* () {
    const { ui, open, answer, emitted } = yield* submitting();
    yield* answer("gone");
    yield* ui.expect(HEADING).toBeFocused(false);
    yield* ui.finishClosingDialog;
    yield* ui.expect(HEADING).toBeFocused();
    yield* open();
    yield* ui.click(CLOSE);
    yield* ui.finishClosingDialog;
    yield* ui.expect(HEADING).toBeFocused(false);
    expect(emitted).toEqual([reported("gone")]);
  });

  it("行き先の要素が無くても失敗せず、閉じて開き直せる", function* () {
    const { ui, open, answer } = yield* submitting();
    yield* answer("lost");
    yield* ui.finishClosingDialog;
    yield* ui.misses(targetText("甲"));
    yield* open(OPEN_SECOND);
    yield* ui.sees(DIALOG, targetText("乙"));
  });

  it("知らせずに閉じる答えでは、何も知らせずに閉じる", function* () {
    const { ui, answer, emitted } = yield* submitting();
    yield* answer("quiet");
    yield* ui.misses(DIALOG);
    yield* ui.finishClosingDialog;
    yield* ui.misses(targetText("甲"));
    expect(emitted).toEqual([]);
  });
});

describe("確認の dialog を出したまま page を離れる", () => {
  it.each([
    ["確認中", undefined, []],
    ["送信中", "理由", []],
    ["結果で閉じる途中", "done", [reported("甲:理由")]],
  ] as const)(
    "%sに離れても、dialog も背景を止める層も残さず、知らせは閉じた分だけになる",
    function* ([, stage, reports]) {
      const page = yield* openPage();
      yield* page.open();
      if (stage !== undefined) {
        yield* page.ui.type(NOTE, "理由");
        yield* page.ui.click(CONFIRM);
      }
      if (stage === "done") {
        yield* page.answer(stage);
      }
      yield* page.setProps({ onPage: false });
      yield* page.ui.misses(
        HtmlLocator.role("dialog"),
        Locator.attr("data-dialog-portal"),
        Locator.attr("data-dialog-blocker"),
      );
      expect(page.emitted).toEqual([...reports]);
    },
  );
});
