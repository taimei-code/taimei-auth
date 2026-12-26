import { Context, Effect, Layer, Option, Semaphore } from "effect";

import { LeftPageSignal } from "../shared/left-page-signal";
import { UnannouncedSpaRequests } from "../shared/spa-http-client";

export class MfaChangesInFlight extends Context.Service<
  MfaChangesInFlight,
  {
    readonly during: <A, E, R>(change: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly settled: Effect.Effect<void>;
  }
>()("mfa/MfaChangesInFlight") {
  static readonly layer = Layer.effect(
    MfaChangesInFlight,
    Effect.map(Semaphore.make(1), (changes) => ({
      during: (change) => changes.withPermit(change),
      settled: changes.withPermit(Effect.void),
    })),
  );
}

export const mfaChanges = Effect.gen(function* () {
  const { mfa } = yield* UnannouncedSpaRequests;
  const leftPage = yield* LeftPageSignal;
  const inFlight = yield* MfaChangesInFlight;
  return {
    activate: (args: Parameters<typeof mfa.activate<"decoded-only">>[0]) =>
      inFlight.during(
        leftPage.raisedIfPageLeft(mfa.activate(args), () => Option.some("MfaEnabled")),
      ),
    disable: (args: Parameters<typeof mfa.disable<"decoded-only">>[0]) =>
      inFlight.during(mfa.disable(args)),
  };
});
