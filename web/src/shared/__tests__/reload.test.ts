import { describe, expect } from "bun:test";
import { Deferred, Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";

import { Reload } from "../reload";
import { button, it, passes, screenOf, wire } from "./screen";

const Message = UiSchema.TaggedEnum({ Saved: { what: Schema.String }, Loaded: {} });
const Events = UiSchema.TaggedEnum({ Notified: { text: Schema.String } });
const notified = (text: string) => Events.Notified({ text });

const opened = Effect.gen(function* () {
  const answers: Array<Deferred.Deferred<void>> = [];
  const Load = Command.make("Load", { mode: "switch" }, () =>
    Effect.suspend(() => {
      const answer = Deferred.makeUnsafe<void>();
      answers.push(answer);
      return Effect.as(Deferred.await(answer), Message.Loaded());
    }),
  );
  const Screen = Html.component({
    name: "ReloadingScreen",
    model: Schema.Struct({ awaitingReload: Schema.Array(Schema.String) }),
    message: Message,
    events: Events,
  }).make({
    init: () => ({ awaitingReload: [] }),
    update: {
      Saved: ($, { what }) => Reload.after($, what, Load.make()),
      Loaded: ($) => Reload.settled($, (step, what) => step.emit(notified(what))),
    },
    view: (h) =>
      h.div.children(
        ...["A", "B"].map((what) => h.button.on("click", Message.Saved({ what })).children(what)),
      ),
  });
  const screen = yield* screenOf(HtmlPlay.make(Screen, {}), wire({}));
  const answerLatest = Effect.suspend(() => {
    const latest = answers.at(-1);
    return latest === undefined ? Effect.void : Deferred.succeed(latest, undefined);
  }).pipe(Effect.andThen(passes(0)));
  return { ...screen, answerLatest, loads: () => answers.length };
});

describe("変更の後の取り直し", () => {
  it("続けて済んだ変更は、最後の取り直しが届いた時に、起きた順に 1 回ずつ知らせ、次の取り直しには持ち越さない", function* () {
    const { ui, emitted, answerLatest, loads } = yield* opened;
    yield* ui.click(button("A"));
    yield* ui.click(button("B"));
    expect([loads(), emitted]).toEqual([2, []]);
    yield* answerLatest;
    expect(emitted).toEqual([notified("A"), notified("B")]);
    yield* ui.click(button("B"));
    yield* answerLatest;
    expect(emitted).toEqual([notified("A"), notified("B"), notified("B")]);
  });

  it("前の取り直しを止めない Command を渡すと、その名前を挙げて落ちる", function* () {
    const LoadTogether = Command.make("LoadTogether", {}, () => Effect.succeed(Message.Loaded()));
    const starts: Array<() => unknown> = [];
    const Screen = Html.component({
      name: "MistakenScreen",
      model: Schema.Struct({ awaitingReload: Schema.Array(Schema.String) }),
      message: Message,
    }).make({
      init: () => ({ awaitingReload: [] }),
      update: {
        Saved: ($, { what }) => {
          starts.push(() => Reload.after($, what, LoadTogether.make()));
          return $;
        },
        Loaded: ($) => $,
      },
      view: (h) => h.button.on("click", Message.Saved({ what: "A" })).children("A"),
    });
    const { ui } = yield* screenOf(HtmlPlay.make(Screen, {}), wire({}));
    yield* ui.click(button("A"));
    expect(starts).toHaveLength(1);
    expect(starts[0]).toThrow('取り直しの Command (LoadTogether) は mode を "switch" にする');
  });
});
