import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { Command, UiSchema } from "effect/ui";

import { messageOnFailure, UndistinguishedFailure } from "./spa-contract-failure";
import { SpaHttpClient } from "./spa-http-client";

export const ReleasedFeaturesOutcome = UiSchema.TaggedEnum({
  SucceededLoadReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  FailedLoadReleasedFeatures: { failure: UndistinguishedFailure },
});
export type ReleasedFeaturesOutcome = typeof ReleasedFeaturesOutcome.Type;

export const releasedFeaturesOf = (
  outcome: ReleasedFeaturesOutcome,
): typeof ReleasedFeatures.Type =>
  ReleasedFeaturesOutcome.match(outcome, {
    SucceededLoadReleasedFeatures: ({ releasedFeatures }) => releasedFeatures,
    FailedLoadReleasedFeatures: () => NOTHING_RELEASED,
  });

export class LoadReleasedFeatures extends Command.Service<LoadReleasedFeatures>()(
  "shared/LoadReleasedFeatures",
  { success: ReleasedFeatures },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        client.releasedFeatures.get().pipe(
          Effect.map((releasedFeatures) =>
            ReleasedFeaturesOutcome.SucceededLoadReleasedFeatures({ releasedFeatures }),
          ),
          messageOnFailure({
            failure: UndistinguishedFailure,
            asUnexpected: [],
            toMessage: (failure) => ReleasedFeaturesOutcome.FailedLoadReleasedFeatures({ failure }),
          }),
          Effect.map(releasedFeaturesOf),
        );
    }),
  );
}
