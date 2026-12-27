import { Context, Deferred, Effect, Layer } from "effect";

export class ChangesInFlight extends Context.Service<
  ChangesInFlight,
  {
    readonly during: <A, E, R>(change: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly settled: Effect.Effect<void>;
  }
>()("shared/ChangesInFlight") {
  static readonly layer = Layer.effect(
    ChangesInFlight,
    Effect.map(Effect.scope, (applicationScope) => {
      const inFlight = new Set<Effect.Effect<unknown>>();
      return {
        during: <A, E, R>(change: Effect.Effect<A, E, R>) =>
          Effect.suspend(() => {
            const done = Deferred.makeUnsafe<A, E>();
            const ended = Effect.exit(Deferred.await(done));
            inFlight.add(ended);
            return Deferred.into(change, done).pipe(
              Effect.ensuring(Effect.sync(() => inFlight.delete(ended))),
              Effect.forkIn(applicationScope, { startImmediately: true }),
              Effect.andThen(Deferred.await(done)),
            );
          }),
        settled: Effect.suspend(() => Effect.all([...inFlight], { discard: true })),
      };
    }),
  );
}
