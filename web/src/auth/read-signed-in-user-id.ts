import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";

import { signInClient } from "./sign-in-client";

export class ReadSignedInUserId extends Command.Service<ReadSignedInUserId>()(
  "auth/ReadSignedInUserId",
  { success: Schema.Option(Schema.String) },
) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise(() => signInClient.getSession()).pipe(
      Effect.map(({ data }) => Option.fromNullishOr(data?.user.id)),
      Effect.catchTag("UnknownError", () => Effect.succeed(Option.none<string>())),
    ),
  );
}
