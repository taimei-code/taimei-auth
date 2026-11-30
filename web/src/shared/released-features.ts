import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { Command } from "foldkit";
import { defineMessageUnion } from "foldkit/message";

import { messageOnFailure, UndistinguishedFailure } from "./spa-contract-failure";
import { SpaHttpClient } from "./spa-http-client";

export const Message = defineMessageUnion({
  CompletedLoadReleasedFeatures: { releasedFeatures: ReleasedFeatures },
});
export type Message = typeof Message.Type;

export const LoadReleasedFeatures = Command.define("LoadReleasedFeatures", {
  messages: [Message.CompletedLoadReleasedFeatures],
  execute: Effect.gen(function* () {
    const client = yield* SpaHttpClient;
    return yield* client.releasedFeatures.get();
  }).pipe(
    messageOnFailure({
      failure: UndistinguishedFailure,
      asUnexpected: [],
      toMessage: () => NOTHING_RELEASED,
    }),
    Effect.map((releasedFeatures) => Message.CompletedLoadReleasedFeatures({ releasedFeatures })),
  ),
});
