import { Context, Deferred, Effect, Layer } from "effect";

export class OwnAccountDeletedSignal extends Context.Service<
  OwnAccountDeletedSignal,
  {
    readonly raisedAfter: <A, E, R>(
      request: Effect.Effect<A, E, R>,
      isOwnAccountDeleted: (response: A) => boolean,
    ) => Effect.Effect<A, E, R>;
    readonly raised: Effect.Effect<void>;
  }
>()("account/OwnAccountDeletedSignal") {
  static readonly layer = Layer.effect(
    OwnAccountDeletedSignal,
    Effect.map(Deferred.make<void>(), (deleted) => ({
      raisedAfter: (request, isOwnAccountDeleted) =>
        request.pipe(
          Effect.tap((response) =>
            isOwnAccountDeleted(response) ? Deferred.succeed(deleted, undefined) : Effect.void,
          ),
          Effect.uninterruptible,
        ),
      raised: Deferred.await(deleted),
    })),
  );
}
