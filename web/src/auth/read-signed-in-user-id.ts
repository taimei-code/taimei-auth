import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";

import { readSession } from "./sign-in-client";

export class ReadSignedInUserId extends Command.Service<ReadSignedInUserId>()(
  "auth/ReadSignedInUserId",
  { success: Schema.Option(Schema.String) },
) {
  static readonly layer = this.toLayer(() =>
    readSession.pipe(
      Effect.map(({ data }) => Option.fromNullishOr(data?.user.id)),
      Effect.catchTag("UnknownError", () => Effect.succeed(Option.none<string>())),
    ),
  );
}
