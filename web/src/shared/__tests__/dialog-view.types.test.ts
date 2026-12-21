import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { dialogFooterView, dialogView } from "../ui/dialog-view";
import { runScoped } from "./effect-ui-runners";

type TakesClass<T> = 0 extends 1 & T ? true : T extends { readonly class: unknown } ? true : false;

const partsTakeClass: Readonly<Record<string, false>> = {
  dialogView: false satisfies TakesClass<ReturnType<typeof dialogView<string>>>,
  dialogFooterView: false satisfies TakesClass<ReturnType<typeof dialogFooterView<string>>>,
};

const ProbeMessage = UiSchema.TaggedEnum({ RequestedClose: {}, SettledClose: {} });

const Probe = Html.component({
  name: "AnimatedDialogProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { RequestedClose: ($) => $.model, SettledClose: ($) => $.model },
  view: (h) =>
    dialogView(h, {
      key: "dialog",
      open: true,
      title: "題",
      description: "説明",
      body: [],
      isClosingBlocked: false,
      onRequestClose: ProbeMessage.RequestedClose(),
      onClosed: ProbeMessage.SettledClose(),
      // @ts-expect-error 閉じる途中の表示は house の dialogView が固定し、呼び手は外せない
      isAnimated: false,
    }),
});

test("house の dialogView が描く dialog は、開閉の animation の class を持つ (外す option を渡せないことは typecheck で検査する)", async () => {
  expect(Object.values(partsTakeClass)).not.toContain(true);
  await runScoped(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Probe, {});
      s.expect(HtmlLocator.role("dialog"))
        .toHaveAttribute("class", /data-\[ending-style\]:opacity-0/)
        .expect(HtmlLocator.role("dialog"))
        .toHaveAttribute("class", /data-\[ending-style\]:scale-95/);
    }),
  );
});
