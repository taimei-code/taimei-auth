import { Context, Effect, Layer, Semaphore } from "effect";

const MORE_THAN_CHANGES_AT_ONCE = 1024;

export class SecurityChangesInFlight extends Context.Service<
  SecurityChangesInFlight,
  {
    readonly during: <A, E, R>(change: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly settled: Effect.Effect<void>;
  }
>()("shared/SecurityChangesInFlight") {
  static readonly layer = Layer.effect(
    SecurityChangesInFlight,
    Effect.map(Semaphore.make(MORE_THAN_CHANGES_AT_ONCE), (changes) => ({
      during: (change) => changes.withPermit(change),
      settled: changes.withPermits(MORE_THAN_CHANGES_AT_ONCE)(Effect.void),
    })),
  );
}
