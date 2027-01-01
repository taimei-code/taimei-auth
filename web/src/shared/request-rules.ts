import { Duration, Effect, Fiber, FiberSet } from "effect";

export const RESPONSE_LIMIT = Duration.seconds(20);

export type RequestRules = {
  readonly change: <A, E, R>(request: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly read: <A, E, R>(request: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
};

export const requestRules = Effect.map(
  FiberSet.make(),
  (changesInFlight): RequestRules => ({
    change: (request) => Effect.flatMap(FiberSet.run(changesInFlight, request), Fiber.join),
    read: (request) => Effect.andThen(FiberSet.awaitEmpty(changesInFlight), request),
  }),
);
