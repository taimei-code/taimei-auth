import { Context, Deferred, Effect, Layer } from "effect";

export class SessionExpiry extends Context.Service<
  SessionExpiry,
  {
    readonly leave: Effect.Effect<never>;
    readonly expired: Effect.Effect<void>;
  }
>()("shared/SessionExpiry") {}

export const sessionExpiryOf = (expired: Deferred.Deferred<void>): SessionExpiry["Service"] => ({
  leave: Deferred.succeed(expired, undefined).pipe(
    Effect.andThen(Effect.interruptible(Effect.never)),
  ),
  expired: Deferred.await(expired),
});

export const SessionExpiryLive = Layer.effect(
  SessionExpiry,
  Effect.map(Deferred.make<void>(), sessionExpiryOf),
);
