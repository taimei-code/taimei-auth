import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { dialogView } from "../ui/dialog-view";
import {
  commandsAfterClose,
  FocusAfterClose,
  moveFocusTo,
  returnFocusToOpener,
} from "../ui/focus-after-close";
import { asFocusTarget, focusTarget } from "../ui/focus-target";
import { runOnTestHost } from "./effect-ui-runners";

const DIALOG_IDS = ["top", "nested", "rowA", "rowB", "option"] as const;

const PageMessage = UiSchema.TaggedEnum({
  RequestedClose: { id: Schema.String },
  SettledClose: { id: Schema.String },
  PressedCloseQuietly: { id: Schema.String },
});

const PageEvents = UiSchema.TaggedEnum({ Reported: { report: Schema.String } });

const Page = Html.component({
  name: "DialogsPage",
  model: Schema.Struct({ open: Schema.Array(Schema.String) }),
  message: PageMessage,
  events: PageEvents,
}).make({
  init: () => ({ open: [...DIALOG_IDS] }),
  update: {
    RequestedClose: ($, { id }) =>
      $.evolve({ open: (open) => open.filter((openId) => openId !== id) }).emit(
        PageEvents.Reported({ report: id }),
      ),
    SettledClose: ($) => $.model,
    PressedCloseQuietly: ($, { id }) =>
      $.evolve({ open: (open) => open.filter((openId) => openId !== id) }),
  },
  view: (h, model) => {
    const dialogFor = (id: string) =>
      dialogView(h, {
        key: id,
        open: model.open.includes(id),
        title: `題 ${id}`,
        description: `説明 ${id}`,
        body: [
          h.button
            .on("click", PageMessage.PressedCloseQuietly({ id }))
            .children(`静かに閉じる ${id}`),
        ],
        isClosingBlocked: false,
        onRequestClose: PageMessage.RequestedClose({ id }),
        onClosed: PageMessage.SettledClose({ id }),
      });
    return h.div.children(
      dialogFor("top"),
      h.section.children(h.div.children(dialogFor("nested"))),
      ["rowA", "rowB"].map(dialogFor),
      model.open.includes("option") && dialogFor("option"),
    );
  },
});

const HostMessage = UiSchema.TaggedEnum({
  PressedLeavePage: {},
  ReportedByPage: { report: Schema.String },
});

const Host = Html.component({
  name: "DialogsHost",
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
const closeButtonOf = (id: string) =>
  Locator.inside(HtmlLocator.role("dialog", { name: `題 ${id}` }), press("閉じる"));

describe("page を離れた時の dialog の片付け", () => {
  test("page の子を外すと、入れ子・配列の行・条件つきで描いた開いた dialog は、portal も背景を押せなくする層も残さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.expect(dialog).toHaveCount(DIALOG_IDS.length);
        yield* play.click(press("ページを離れる"));
        yield* play.expect(dialog).toBeAbsent();
        yield* play.expect(dialogPortal).toBeAbsent();
        yield* play.expect(dialogBlocker).toBeAbsent();
      }),
    );
  });

  test("閉じた直後に page を離れても、dialog の portal も背景を押せなくする層も残らない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(closeButtonOf("nested"));
        yield* play.click(press("静かに閉じる option"));
        yield* play.click(press("ページを離れる"));
        yield* play.expect(dialog).toBeAbsent();
        yield* play.expect(dialogPortal).toBeAbsent();
        yield* play.expect(dialogBlocker).toBeAbsent();
      }),
    );
  });

  test("閉じる要求で報告を出した後に page を離れても、報告は親に届いたまま、dialog は何も残さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(closeButtonOf("top"));
        yield* play.click(press("ページを離れる"));
        yield* play.expect(dialogPortal).toBeAbsent();
        yield* play.expect(dialogBlocker).toBeAbsent();
        expect(play.root.model()?.reports).toEqual(["top"]);
      }),
    );
  });

  test("閉じている dialog は portal を描かず、page を離れても報告を出さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        for (const id of DIALOG_IDS) {
          yield* play.click(press(`静かに閉じる ${id}`));
        }
        yield* play.expect(dialogPortal).toBeAbsent();
        yield* play.click(press("ページを離れる"));
        yield* play.expect(dialogPortal).toBeAbsent();
        expect(play.root.model()?.reports).toEqual([]);
      }),
    );
  });
});

describe("page を離れる前に親へ届いた報告", () => {
  test("条件つきで描いた dialog と配列の行の dialog の報告は、閉じる要求の時に親へ届き、page を離れた後も親に残る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(closeButtonOf("option"));
        yield* play.click(closeButtonOf("rowB"));
        yield* play.click(press("ページを離れる"));
        expect(play.root.model()?.reports).toEqual(["option", "rowB"]);
      }),
    );
  });

  test("報告は閉じる要求の update で親へ届き、page を離れても増えも減りもしない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(closeButtonOf("top"));
        expect(play.root.model()?.reports).toEqual(["top"]);
        yield* play.click(press("ページを離れる"));
        expect(play.root.model()?.reports).toEqual(["top"]);
      }),
    );
  });

  test("報告を出さずに閉じた dialog と、何もしない page は、親へ報告を届けない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(press("静かに閉じる nested"));
        yield* play.click(press("ページを離れる"));
        expect(play.root.model()?.reports).toEqual([]);

        const empty = yield* HtmlPlay.make(Host, {});
        yield* empty.click(press("ページを離れる"));
        expect(empty.root.model()?.reports).toEqual([]);
      }),
    );
  });
});

const FOCUS_TARGET_ID = "focus-target";

const ClosingMessage = UiSchema.TaggedEnum({
  RequestedCloseReturningToOpener: {},
  RequestedCloseMovingFocus: {},
  RequestedCloseQuietly: {},
  SettledClose: {},
});

const ClosingPage = Html.component({
  name: "ClosingPage",
  model: Schema.Struct({
    open: Schema.Boolean,
    focusAfterClose: FocusAfterClose,
    reports: Schema.Array(Schema.String),
  }),
  message: ClosingMessage,
}).make({
  init: () => ({ open: true, focusAfterClose: returnFocusToOpener, reports: [] }),
  update: {
    RequestedCloseReturningToOpener: ($) =>
      $.evolve({
        open: false,
        focusAfterClose: returnFocusToOpener,
        reports: (reports) => [...reports, "報告"],
      }),
    RequestedCloseMovingFocus: ($) =>
      $.evolve({
        open: false,
        focusAfterClose: moveFocusTo(FOCUS_TARGET_ID),
        reports: (reports) => [...reports, "報告"],
      }),
    RequestedCloseQuietly: ($) => $.evolve({ open: false }),
    SettledClose: ($) =>
      $.evolve({ focusAfterClose: returnFocusToOpener }).run(
        ...commandsAfterClose($.model.focusAfterClose),
      ),
  },
  view: (h, model) =>
    h.div.children(
      asFocusTarget(h.h1, FOCUS_TARGET_ID).children("見出し"),
      h.button
        .on("click", ClosingMessage.RequestedCloseReturningToOpener())
        .children("Opener へ戻して閉じる"),
      h.button
        .on("click", ClosingMessage.RequestedCloseMovingFocus())
        .children("見出しへ移して閉じる"),
      h.button.on("click", ClosingMessage.RequestedCloseQuietly()).children("報告せず閉じる"),
      h.button.on("click", ClosingMessage.SettledClose()).children("閉じ終わり"),
      dialogView(h, {
        key: "closing",
        open: model.open,
        title: "題",
        description: "説明",
        body: [],
        isClosingBlocked: false,
        onRequestClose: ClosingMessage.RequestedCloseQuietly(),
        onClosed: ClosingMessage.SettledClose(),
      }),
    ),
});

const heading = HtmlLocator.role("heading", { name: "見出し" });

describe("閉じ終わりの focus の行き先", () => {
  test("閉じ終わりの Command は、returnFocusToOpener なら無く、moveFocusTo なら focusTarget を 1 つだけ出す", () => {
    const described = (commands: ReturnType<typeof commandsAfterClose>) =>
      commands.map(({ name, args }) => ({ name, args: JSON.stringify(args) }));
    expect(commandsAfterClose(returnFocusToOpener)).toEqual([]);
    expect(commandsAfterClose(moveFocusTo(FOCUS_TARGET_ID))).toHaveLength(1);
    expect(described(commandsAfterClose(moveFocusTo(FOCUS_TARGET_ID)))).toEqual(
      described([focusTarget(FOCUS_TARGET_ID)]),
    );
  });

  test("moveFocusTo で閉じると、閉じる要求の時には focus を動かさず、閉じ終わりの時に行き先の見出しへ移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ClosingPage, {});
        yield* play.click(press("見出しへ移して閉じる"));
        yield* play.expect(heading).toBeFocused(false);
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused();
      }),
    );
  });

  test("returnFocusToOpener で閉じると、閉じ終わりに見出しへ focus を移さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ClosingPage, {});
        yield* play.click(press("Opener へ戻して閉じる"));
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
      }),
    );
  });

  test("報告を出さずに閉じた時は、閉じ終わりに見出しへ focus を移さず、報告も出さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ClosingPage, {});
        yield* play.click(press("報告せず閉じる"));
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
        expect(play.root.model()?.reports).toEqual([]);
      }),
    );
  });

  test("閉じ終わった後は、行き先を持ち越さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ClosingPage, {});
        yield* play.click(press("見出しへ移して閉じる"));
        yield* play.click(press("閉じ終わり"));
        expect(play.root.model()?.focusAfterClose).toEqual(returnFocusToOpener);
        yield* play.expect(heading).toBeFocused();
        yield* play.click(press("閉じ終わり"));
        yield* play.expect(heading).toBeFocused(false);
      }),
    );
  });
});
