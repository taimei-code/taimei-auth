import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

import { AuthClient } from "../shared/auth-client";

export class ReadSignedInUserId extends Command.Service<ReadSignedInUserId>()(
  "auth/ReadSignedInUserId",
  { success: Schema.Option(Schema.String) },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) => () =>
        auth.signedInUser.pipe(
          Effect.map(({ id }) => id),
          Effect.option,
        ),
    ),
  );
}
