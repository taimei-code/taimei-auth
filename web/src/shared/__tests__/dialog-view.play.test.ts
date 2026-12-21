import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { dialogEmitsOf, dialogFooterView, dialogView } from "../ui/dialog-view";
import { runOnTestHost } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({
  PressedOpen: {},
  PressedBlock: {},
  RequestedCloseDialog: {},
  SettledDialogClose: {},
  PressedSaved: {},
});

const Probe = Html.component({
  name: "DialogWiringProbe",
  model: Schema.Struct({
    open: Schema.Boolean,
    blocked: Schema.Boolean,
    log: Schema.Array(Schema.String),
  }),
  message: ProbeMessage,
}).make({
  init: () => ({ open: true, blocked: false, log: [] }),
  update: {
    PressedOpen: ($) => $.evolve({ open: true }),
    PressedBlock: ($) => $.evolve({ blocked: true }),
    RequestedCloseDialog: ($) =>
      $.evolve({ open: false, log: (log) => [...log, "requested-close"] }),
    SettledDialogClose: ($) => $.evolve({ log: (log) => [...log, "settled-close"] }),
    PressedSaved: ($) => $.evolve({ log: (log) => [...log, "saved"] }),
  },
  view: (h, model) =>
    h.div.children(
      h.button.on("click", ProbeMessage.PressedOpen()).children("開く"),
      h.button.on("click", ProbeMessage.PressedBlock()).children("閉じさせない"),
      dialogView(h, {
        key: "wiring",
        open: model.open,
        title: "題",
        description: "説明",
        body: [
          h.p.children("本文"),
          dialogFooterView(h, [h.button.on("click", ProbeMessage.PressedSaved()).children("保存")]),
        ],
        isClosingBlocked: model.blocked,
        onRequestClose: ProbeMessage.RequestedCloseDialog(),
        onClosed: ProbeMessage.SettledDialogClose(),
      }),
    ),
});

const press = (label: string) => HtmlLocator.role("button", { name: label });
const dialog = HtmlLocator.role("dialog", { name: "題" });
const backdrop = Locator.attr("data-dialog-backdrop");

describe("dialogView を Play で動かす", () => {
  test("閉じる button は、送信中でなければ閉じる要求を親の message にし、dialog は閉じる", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Probe, {});
        yield* play.expect(dialog).toExist();
        yield* play.click(press("閉じる"));
        expect(play.root.model()?.log).toEqual(["requested-close"]);
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });

  test("外側の click も閉じる要求を親の message にする", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Probe, {});
        yield* play.click(backdrop);
        expect(play.root.model()?.log).toEqual(["requested-close"]);
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });

  test("閉じさせない間は、閉じる button が無効で、外側の click も親の message にならず、dialog は残る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Probe, {});
        yield* play.click(press("閉じさせない"));
        yield* play.expect(press("閉じる")).toBeDisabled();
        yield* play.click(backdrop);
        expect(play.root.model()?.log).toEqual([]);
        yield* play.expect(dialog).toExist();
      }),
    );
  });

  test("閉じている dialog は何も描かず、開き直すと描く", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Probe, {});
        yield* play.click(press("閉じる"));
        yield* play.expect(Locator.attr("data-dialog-portal")).toBeAbsent();
        yield* play.click(press("開く"));
        yield* play.expect(dialog).toExist();
      }),
    );
  });

  test("body と footer は popup の中に置かれ、body の操作は親の message になる", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Probe, {});
        yield* play.expect(Locator.inside(dialog, Locator.text("本文"))).toExist();
        yield* play.click(Locator.inside(dialog, press("保存")));
        expect(play.root.model()?.log).toEqual(["saved"]);
      }),
    );
  });
});

describe("dialogEmitsOf", () => {
  const REASONS = [
    "trigger-press",
    "outside-press",
    "escape-key",
    "close-press",
    "focus-out",
    "close-watcher",
  ] as const;

  const emits = (isClosingBlocked: boolean) =>
    dialogEmitsOf({ isClosingBlocked, onRequestClose: "要求", onClosed: "閉じ終わり" });

  test("閉じる要求は、理由によらず 1 つの message にする (Escape・外側の press・close-watcher を含む)", () => {
    expect(REASONS.map((reason) => emits(false).RequestedClose({ reason }))).toEqual(
      REASONS.map(() => "要求"),
    );
  });

  test("閉じさせない間は、閉じる要求をどの理由でも受けない", () => {
    expect(REASONS.map((reason) => emits(true).RequestedClose({ reason }))).toEqual(
      REASONS.map(() => undefined),
    );
  });

  test("閉じ終わり (Settled の open が false) だけを message にし、閉じさせない間も受ける", () => {
    expect(emits(false).Settled({ open: false })).toBe("閉じ終わり");
    expect(emits(true).Settled({ open: false })).toBe("閉じ終わり");
    expect(emits(false).Settled({ open: true })).toBeUndefined();
  });

  test("開く要求は受けない", () => {
    expect(emits(false).RequestedOpen()).toBeUndefined();
  });
});
