import { Context, Deferred, Duration, Effect, Layer, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";

import { updateSignedInUser } from "../auth/sign-in-client";
import { SessionExpiry } from "../shared/session-expiry";
import { messageOnFailure, UndistinguishedFailure } from "../shared/spa-contract-failure";
import { SPA_RESPONSE_LIMIT, SpaHttpClient } from "../shared/spa-http-client";

export const AvatarUploadOutcome = UiSchema.TaggedEnum({
  Saved: { imageUrl: Schema.String },
  SentButNotSaved: { imageUrl: Schema.String },
  NotSent: { failure: UndistinguishedFailure },
});
export type AvatarUploadOutcome = typeof AvatarUploadOutcome.Type;

export class LatestAvatarUpload extends Context.Service<
  LatestAvatarUpload,
  {
    readonly run: <R>(
      upload: Effect.Effect<AvatarUploadOutcome, never, R>,
    ) => Effect.Effect<AvatarUploadOutcome, never, R>;
    readonly isRunning: Effect.Effect<boolean>;
    readonly outcome: Effect.Effect<AvatarUploadOutcome>;
  }
>()("account/LatestAvatarUpload") {
  static readonly layer = Layer.effect(
    LatestAvatarUpload,
    Effect.map(Effect.scope, (applicationScope) => {
      let maybeLatest = Option.none<Deferred.Deferred<AvatarUploadOutcome>>();
      return {
        run: (upload) =>
          Effect.suspend(() => {
            const settled = Deferred.makeUnsafe<AvatarUploadOutcome>();
            maybeLatest = Option.some(settled);
            return Deferred.into(upload, settled).pipe(
              Effect.forkIn(applicationScope, { startImmediately: true }),
              Effect.andThen(Deferred.await(settled)),
            );
          }),
        isRunning: Effect.sync(() =>
          Option.exists(maybeLatest, (settled) => !Deferred.isDoneUnsafe(settled)),
        ),
        outcome: Effect.suspend(() =>
          Option.match(maybeLatest, { onNone: () => Effect.never, onSome: Deferred.await }),
        ),
      };
    }),
  );
}

export const BLOB_SEND_LIMIT = Duration.minutes(2);

const sendBlob = (file: File, token: string) =>
  Effect.tryPromise((abortSignal) =>
    import("@vercel/blob/client").then(({ put }) =>
      put(file.name, file, { access: "public", token, abortSignal }),
    ),
  ).pipe(Effect.timeout(BLOB_SEND_LIMIT));

const sendAndSave = Effect.fnUntraced(function* (file: File, token: string) {
  const { url: imageUrl } = yield* sendBlob(file, token);
  const sessionExpiry = yield* SessionExpiry;
  return yield* updateSignedInUser({ image: imageUrl }).pipe(
    Effect.timeout(SPA_RESPONSE_LIMIT),
    Effect.as(AvatarUploadOutcome.Saved({ imageUrl })),
    Effect.catchTag("Unauthorized", () => sessionExpiry.leave),
    Effect.catchTag(["UserNotUpdated", "TimeoutError"], () =>
      Effect.succeed(AvatarUploadOutcome.SentButNotSaved({ imageUrl })),
    ),
  );
});

export class UploadAvatar extends Command.Service<UploadAvatar>()("account/UploadAvatar", {
  args: { file: Schema.instanceOf(File) },
  success: AvatarUploadOutcome,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const latest = yield* LatestAvatarUpload;
      const sessionExpiry = yield* SessionExpiry;
      return ({ file }) =>
        client.account
          .avatarUploadToken({
            payload: { type: "blob.generate-client-token", payload: { pathname: file.name } },
          })
          .pipe(
            Effect.flatMap(({ clientToken }) => sendAndSave(file, clientToken)),
            Effect.catchTag(["UnknownError", "TimeoutError"], () =>
              Effect.succeed(AvatarUploadOutcome.NotSent({ failure: "Unexpected" })),
            ),
            messageOnFailure({
              failure: UndistinguishedFailure,
              toMessage: (failure) => AvatarUploadOutcome.NotSent({ failure }),
            }),
            Effect.provideService(SessionExpiry, sessionExpiry),
            latest.run,
          );
    }),
  );
}

export class AwaitAvatarUpload extends Command.Service<AwaitAvatarUpload>()(
  "account/AwaitAvatarUpload",
  { success: AvatarUploadOutcome },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const latest = yield* LatestAvatarUpload;
      return () => latest.outcome;
    }),
  );
}
