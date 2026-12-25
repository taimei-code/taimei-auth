import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { Command } from "effect/ui";

import { messageOnFailure, UndistinguishedFailure } from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";

export class LoadReleasedFeatures extends Command.Service<LoadReleasedFeatures>()(
  "app/LoadReleasedFeatures",
  { success: ReleasedFeatures },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        client.releasedFeatures.get().pipe(
          messageOnFailure({
            failure: UndistinguishedFailure,
            toMessage: (failure) => ({ failure }),
          }),
          Effect.map((settled) => ("failure" in settled ? NOTHING_RELEASED : settled)),
        );
    }),
  );
}
