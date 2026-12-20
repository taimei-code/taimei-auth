import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { Command } from "foldkit";
import { defineMessageUnion } from "foldkit/message";

import { messageOnFailure, UndistinguishedFailure } from "../spa-contract-failure";
import { SpaHttpClient } from "../spa-http-client";

export const Message = defineMessageUnion({
  SucceededLoadReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  FailedLoadReleasedFeatures: { failure: UndistinguishedFailure },
});
export type Message = typeof Message.Type;

export const LoadReleasedFeatures = Command.define("LoadReleasedFeatures", {
  messages: [Message.SucceededLoadReleasedFeatures, Message.FailedLoadReleasedFeatures],
  execute: Effect.gen(function* () {
    const client = yield* SpaHttpClient;
    const releasedFeatures = yield* client.releasedFeatures.get();
    return Message.SucceededLoadReleasedFeatures({ releasedFeatures });
  }).pipe(
    messageOnFailure({
      failure: UndistinguishedFailure,
      asUnexpected: [],
      toMessage: (failure) => Message.FailedLoadReleasedFeatures({ failure }),
    }),
  ),
});

export const releasedFeaturesOf = (message: Message): typeof ReleasedFeatures.Type =>
  Message.match(message, {
    SucceededLoadReleasedFeatures: ({ releasedFeatures }) => releasedFeatures,
    FailedLoadReleasedFeatures: () => NOTHING_RELEASED,
  });
