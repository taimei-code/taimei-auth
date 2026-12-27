import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";

import { SessionExpiry } from "../shared/session-expiry";
import { readSession } from "./sign-in-client";

export class ReadSignedInUserId extends Command.Service<ReadSignedInUserId>()(
  "auth/ReadSignedInUserId",
  { success: Schema.Option(Schema.String) },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      SessionExpiry,
      (sessionExpiry) => () =>
        readSession(sessionExpiry).pipe(
          Effect.map(({ user }) => Option.some(user.id)),
          Effect.catchTag("AuthClientFailed", () => Effect.succeed(Option.none<string>())),
        ),
    ),
  );
}
