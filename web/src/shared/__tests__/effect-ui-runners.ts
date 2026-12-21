import { type Duration, Effect, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { TestHost } from "effect/ui/testing";

export const runScoped = <A, E>(body: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.scoped(body));

export const runOnTestHost = <A, E>(
  body: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(body).pipe(
      Effect.provide(TestHost.layer().pipe(Layer.provideMerge(TestClock.layer()))),
    ),
  );

export const advanceClock = (duration: Duration.Input): Effect.Effect<void> =>
  TestClock.adjust(duration);
