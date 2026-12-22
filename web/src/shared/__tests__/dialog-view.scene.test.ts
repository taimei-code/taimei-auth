import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { kitDialogClassNames } from "../ui/class-names";
import { dialogFooterView, dialogView } from "../ui/dialog-view";
import { asFocusTarget } from "../ui/focus-target";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ RequestedClose: {}, SettledClose: {} });

const probe = (config: Readonly<{ open: boolean; isClosingBlocked: boolean }>) =>
  Html.component({
    name: "DialogSceneProbe",
    model: Schema.Null,
    message: ProbeMessage,
  }).make({
    init: () => null,
    update: { RequestedClose: ($) => $.model, SettledClose: ($) => $.model },
    view: (h) =>
      dialogView(h, {
        key: "scene",
        ...config,
        title: "削除の確認",
        description: "この操作は戻せません",
        body: [h.p.children("本文"), dialogFooterView(h, [h.button.children("削除")])],
        onRequestClose: ProbeMessage.RequestedClose(),
        onClosed: ProbeMessage.SettledClose(),
      }),
  });

const dialog = HtmlLocator.role("dialog", { name: "削除の確認" });

describe("dialogView", () => {
  test("popup は dialog の役割で、title で名前を、description で説明を持ち、house の class を持つ", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        s.expect(dialog)
          .toHaveAttributes({
            role: "dialog",
            "aria-modal": "true",
            class: kitDialogClassNames.content,
            "aria-labelledby": /.+/,
            "aria-describedby": /.+/,
          })
          .expect(Locator.tag("h2"))
          .toHaveAttribute("class", kitDialogClassNames.title)
          .expect(Locator.tag("h2"))
          .toHaveText("削除の確認")
          .expect(Locator.text("この操作は戻せません"))
          .toHaveAttribute("class", kitDialogClassNames.description);
      }),
    );
  });

  test("kit が focus を枠に移しても、枠は輪郭を描かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        s.expect(dialog).toHaveAttribute("class", /(^| )focus:outline-none( |$)/);
      }),
    );
  });

  test("backdrop は overlay の class を持ち、閉じる途中の表示を kit の data 属性の class で持つ", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        s.expect(Locator.attr("data-dialog-backdrop")).toHaveAttributes({
          class: kitDialogClassNames.overlay,
          role: "presentation",
        });
        s.expect(Locator.attr("data-dialog-backdrop")).toHaveAttribute(
          "class",
          /data-\[ending-style\]:opacity-0/,
        );
      }),
    );
  });

  test("閉じる button は icon と読み上げ用の「閉じる」を持ち、閉じさせない間は無効になる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const free = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        free
          .expect(HtmlLocator.role("button", { name: "閉じる" }))
          .toHaveAttributes({ type: "button", class: kitDialogClassNames.close, disabled: false })
          .expect(
            Locator.inside(HtmlLocator.role("button", { name: "閉じる" }), Locator.tag("svg")),
          )
          .toExist()
          .expect(Locator.text("閉じる"))
          .toHaveAttribute("class", "sr-only");

        const blocked = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: true }), {});
        blocked.expect(HtmlLocator.role("button", { name: "閉じる" })).toBeDisabled();
      }),
    );
  });

  test("footer は footer の class で、body の後に並ぶ", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        s.expect(
          Locator.inside(Locator.attr("class", kitDialogClassNames.footer), Locator.text("削除")),
        ).toExist();
      }),
    );
  });

  test("title と description は header の class の中に並び、dialog 全体は display: contents の wrapper の中に置かれる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: true, isClosingBlocked: false }), {});
        const header = Locator.attr("class", kitDialogClassNames.header);
        s.expect(Locator.inside(header, Locator.tag("h2")))
          .toExist()
          .expect(Locator.inside(header, Locator.text("この操作は戻せません")))
          .toExist()
          .expect(Locator.inside(Locator.attr("class", "contents"), dialog))
          .toExist();
      }),
    );
  });

  test("閉じている間は dialog も portal も描かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(probe({ open: false, isClosingBlocked: false }), {});
        s.expect(dialog).toBeAbsent().expect(Locator.attr("data-dialog-portal")).toBeAbsent();
      }),
    );
  });
});

const FocusTargetProbe = Html.component({
  name: "FocusTargetProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { RequestedClose: ($) => $.model, SettledClose: ($) => $.model },
  view: (h) => asFocusTarget(h.h1, "page-title").children("見出し"),
});

describe("asFocusTarget", () => {
  test("見出しに id と tabindex=-1 を付け、focus の行き先として focus できるようにする", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(FocusTargetProbe, {});
        s.expect(HtmlLocator.role("heading", { name: "見出し" })).toHaveAttributes({
          id: "page-title",
          tabindex: "-1",
        });
      }),
    );
  });
});
