import { describe, expect, test } from "bun:test";
import { Effect, Logger, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";

import { crashView } from "../crash-view";
import { runOnTestHost } from "./effect-ui-runners";

const RELOAD_REQUEST = "問題が発生しました。ページを再読み込みしてください。";

const Crashing = Html.component({
  name: "Crashing",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: () => {
    throw new Error("view が落ちた");
  },
});

describe("crashView", () => {
  test("root が落ちると、root の代わりに再読み込みを促す見出しを出す", async () => {
    const shown = await runOnTestHost(
      Effect.gen(function* () {
        const root = yield* TestHost.mount(Crashing, {}, { fallback: crashView }).pipe(
          Effect.provide(Logger.layer([])),
        );
        return root.query(HtmlLocator.role("heading", { level: 1, name: RELOAD_REQUEST }));
      }),
    );
    expect(shown).toBeDefined();
  });
});
