import { Context, Effect, Layer, Schedule } from "effect";
import { TtlStoreError, timeoutAsBoundary, tryTtlStore } from "./errors";
import type { TtlStoreBackend } from "./ttl-store";

type AsEffect<Method> = Method extends (...args: infer Args) => Promise<infer A>
  ? (...args: Args) => Effect.Effect<A, TtlStoreError>
  : never;

export class TtlStore extends Context.Service<
  TtlStore,
  { [Method in keyof TtlStoreBackend]: AsEffect<TtlStoreBackend[Method]> }
>()("taimei/TtlStore") {}

const TTL_STORE_TIMEOUT = "2 seconds";
const retrySchedule = Schedule.exponential("100 millis").pipe(Schedule.jittered);
const withTtlStoreTimeout = timeoutAsBoundary(TtlStoreError, TTL_STORE_TIMEOUT);

const withTtlStoreRetry = <A, R>(
  effect: Effect.Effect<A, TtlStoreError, R>,
): Effect.Effect<A, TtlStoreError, R> =>
  effect.pipe(Effect.retry({ schedule: retrySchedule, times: 3 }));

const attemptOnce = <A>(thunk: () => Promise<A>): Effect.Effect<A, TtlStoreError> =>
  withTtlStoreTimeout(tryTtlStore(thunk));
const readWithRetry = <A>(thunk: () => Promise<A>): Effect.Effect<A, TtlStoreError> =>
  withTtlStoreRetry(attemptOnce(thunk));

export const ttlStoreLayer = (backend: TtlStoreBackend) =>
  Layer.succeed(
    TtlStore,
    TtlStore.of({
      get: (key) => readWithRetry(() => backend.get(key)),
      set: (key, value, ttl) => attemptOnce(() => backend.set(key, value, ttl)),
      delete: (key) => attemptOnce(() => backend.delete(key)),
      getAndDelete: (key) => attemptOnce(() => backend.getAndDelete(key)),
      writeSession: (key, value, ttl) => attemptOnce(() => backend.writeSession(key, value, ttl)),
      endSession: (key) => attemptOnce(() => backend.endSession(key)),
      mergeSessionIndex: (key, value) => attemptOnce(() => backend.mergeSessionIndex(key, value)),
      incrementRateWindow: (key, windowSec, windowFrom) =>
        attemptOnce(() => backend.incrementRateWindow(key, windowSec, windowFrom)),
      ping: () => attemptOnce(backend.ping),
    }),
  );
