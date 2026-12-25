import { Effect, Fiber } from "effect";
import { AsyncLocalStorage } from "node:async_hooks";
import { captureCause } from "./sentry";

type WaitUntil = (promise: Promise<unknown>) => void;

const waitUntilStore = new AsyncLocalStorage<WaitUntil>();

export function withWaitUntil<T>(waitUntil: WaitUntil, fn: () => T): T {
  return waitUntilStore.run(waitUntil, fn);
}

const captureDefect = (defect: unknown) =>
  captureCause({ tags: { component: "background" } })({ cause: defect });

export const runInBackground = <A, R>(effect: Effect.Effect<A, never, R>) =>
  effect.pipe(
    Effect.catchDefect(captureDefect),
    Effect.forkDetach,
    Effect.map((fiber): void => waitUntilStore.getStore()?.(Effect.runPromise(Fiber.await(fiber)))),
  );
