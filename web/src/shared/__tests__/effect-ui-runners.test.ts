import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "./effect-ui-runners";

const SaverMessage = UiSchema.TaggedEnum({
  ClickedSave: {},
  SucceededSave: {},
});

class Save extends Command.Service<Save>()("shared/test/Save", {
  args: {},
  success: SaverMessage,
}) {}

const Saver = Html.component({
  name: "Saver",
  model: Schema.Struct({ saved: Schema.Boolean }),
  message: SaverMessage,
}).make({
  init: () => ({ saved: false }),
  update: {
    ClickedSave: ($) => $.run(Save.make({})),
    SucceededSave: ($) => $.evolve({ saved: true }),
  },
  view: (h, model) =>
    h.div(
      h.button.on("click", SaverMessage.ClickedSave()).children("保存"),
      model.saved && h.p.attr("role", "status").children("保存しました"),
    ),
});

const SAVE_TAKES = "2 seconds";

const SaverTakingTime = Saver.pipe(
  Component.provide(
    Save.toLayer(() => Effect.sleep(SAVE_TAKES).pipe(Effect.as(SaverMessage.SucceededSave()))),
  ),
);

const save = HtmlLocator.role("button", { name: "保存" });
const saved = HtmlLocator.role("status");

describe("runScoped は Story を走らせ、Scope を閉じる時に解決していない Command を調べる", () => {
  test("Command を解決した Story は通る", async () => {
    const model = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(Saver, {});
        s.send(SaverMessage.ClickedSave())
          .expectExact(Save)
          .resolve(Save, SaverMessage.SucceededSave());
        return s.model;
      }),
    );
    expect(model).toEqual({ saved: true });
  });

  test("解決していない Command を残した Story は落ちる", async () => {
    const leftPending = runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(Saver, {});
        s.send(SaverMessage.ClickedSave()).expectExact(Save);
      }),
    );
    await expect(leftPending).rejects.toThrow(/is pending/);
  });
});

describe("runScoped は Scene を DOM の library 無しで走らせる", () => {
  test("button を押して Command を解決すると、view が保存の済んだ文言を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Saver, {});
        s.expect(saved)
          .toBeAbsent()
          .click(save)
          .expectExact(Save)
          .resolve(Save, SaverMessage.SucceededSave())
          .expect(saved)
          .toHaveText("保存しました");
      }),
    );
    expect("document" in globalThis).toBe(false);
  });

  test("解決していない Command を残した Scene は落ちる", async () => {
    const leftPending = runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Saver, {});
        s.click(save).expectExact(Save);
      }),
    );
    await expect(leftPending).rejects.toThrow(/is pending/);
  });
});

describe("runOnTestHost は Play を TestHost と TestClock の上で走らせる", () => {
  test("Command の中の Effect.sleep は、TestClock.adjust で時計を進めるまで終わらない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SaverTakingTime, {});
        yield* play.click(save);
        yield* play.expect(saved).toBeAbsent();
        yield* TestClock.adjust(SAVE_TAKES);
        yield* play.expect(saved).toHaveText("保存しました");
      }),
    );
  });
});
