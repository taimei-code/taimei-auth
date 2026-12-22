import { Duration, Effect, Layer, Redacted, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, Copy } from "lucide";

import { Submission } from "../shared/submission";
import { buttonView } from "../shared/ui/button-view";

const Shown = UiSchema.TaggedEnum({ Idle: {}, Copied: {}, NotCopied: {} });

const CopiedText = Schema.Redacted(Schema.String);

export const CopyResultMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopyText: {},
  FailedCopyText: {},
  CompletedWaitBeforeHidingCopyResult: {},
});

const COPY_RESULT_DISPLAY = Duration.seconds(3);

export class CopyText extends Command.Service<CopyText>()("mfa/CopyText", {
  args: { text: CopiedText },
  success: CopyResultMessage,
}) {
  static readonly layer = this.toLayer(({ text }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(Redacted.value(text))).pipe(
      Effect.as(CopyResultMessage.SucceededCopyText()),
      Effect.catchTag("UnknownError", () => Effect.succeed(CopyResultMessage.FailedCopyText())),
    ),
  );
}

export class WaitBeforeHidingCopyResult extends Command.Service<WaitBeforeHidingCopyResult>()(
  "mfa/WaitBeforeHidingCopyResult",
  { success: CopyResultMessage, mode: "switch" },
) {
  static readonly layer = this.toLayer(() =>
    Effect.sleep(COPY_RESULT_DISPLAY).pipe(
      Effect.as(CopyResultMessage.CompletedWaitBeforeHidingCopyResult()),
    ),
  );
}

export const CopyResultNoDeps = Html.component({
  name: "CopyResult",
  props: Schema.Struct({ text: CopiedText, label: Schema.String }),
  model: Schema.Struct({ shown: Shown }),
  message: CopyResultMessage,
}).make({
  init: () => ({ shown: Shown.Idle() }),
  update: {
    ClickedCopy: ($) => $.run(CopyText.make({ text: $.props.text })),
    SucceededCopyText: ($) =>
      $.evolve({ shown: Shown.Copied() }).run(WaitBeforeHidingCopyResult.make()),
    FailedCopyText: ($) =>
      $.evolve({ shown: Shown.NotCopied() }).run(WaitBeforeHidingCopyResult.make()),
    CompletedWaitBeforeHidingCopyResult: ($) => $.evolve({ shown: Shown.Idle() }),
  },
  view: (h, { shown }) =>
    View.build(h.div.class("flex items-center gap-2"), [
      buttonView(h, {
        label: h.props.label,
        type: "button",
        look: "outlineSmall",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: CopyResultMessage.ClickedCopy(),
        icon: Shown.guards.Copied(shown) ? Check : Copy,
      }),
      View.build(h.span.attr("role", "status"), [
        Shown.match(shown, {
          Idle: () => undefined,
          Copied: () => h.span.class("text-xs text-muted-foreground").children("コピーしました"),
          NotCopied: () =>
            h.span.class("text-xs text-destructive").children("コピーできませんでした"),
        }),
      ]),
    ]),
});

export const CopyResult = CopyResultNoDeps.pipe(
  Component.provide(Layer.mergeAll(CopyText.layer, WaitBeforeHidingCopyResult.layer)),
);
