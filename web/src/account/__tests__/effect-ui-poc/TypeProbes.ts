import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { RevokeSession, RevokeSessionFailed, SessionsMessage } from "./SessionsUi";

export const ProbeUnmatched = Html.component({
  name: "ProbeUnmatched",
  model: Schema.Struct({ notice: Schema.String }),
  message: SessionsMessage,
}).make({
  init: () => ({ notice: "" }),
  update: {
    ClickedRevoke: ($, { id }) => $.run(RevokeSession.make({ id })),
    SucceededRevokeSession: ($) => $.model,
    FailedRevokeSession: ($) => $.model,
  },
  view: (h) => h.div(),
});

const ProbeMessage = UiSchema.TaggedEnum({ Loaded: {}, Failed: {} });

export class BodyReturnsMessage extends Command.Service<BodyReturnsMessage>()(
  "probe/BodyReturnsMessage",
  { args: {}, success: ProbeMessage },
) {
  static readonly layerLeaksFailure = this.toLayer(() =>
    Effect.fail(new RevokeSessionFailed()).pipe(Effect.as(ProbeMessage.Loaded())),
  );
}

export const ProbeInitRuns = Html.component({
  name: "ProbeInitRuns",
  model: Schema.Struct({ loaded: Schema.Boolean }),
  message: ProbeMessage,
}).make({
  init: ($) => $.set({ loaded: false }).run(BodyReturnsMessage.make({})),
  update: ($, message) =>
    ProbeMessage.match(message, {
      Loaded: () => $.evolve({ loaded: true }),
      Failed: () => $.model,
    }),
  view: (h) => h.div(),
});

export const ProbeMissingHandler = Html.component({
  name: "ProbeMissingHandler",
  model: Schema.Struct({ loaded: Schema.Boolean }),
  message: ProbeMessage,
}).make({
  init: () => ({ loaded: false }),
  update: {
    Loaded: ($) => $.evolve({ loaded: true }),
  },
  view: (h) => h.div(),
});
