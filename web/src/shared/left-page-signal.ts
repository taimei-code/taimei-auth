import { Context, Effect, Layer, Option, PubSub, Stream } from "effect";

export type LeftPageOutcome =
  | "CompanyChanged"
  | "MfaEnabled"
  | "PasskeyRegistered"
  | "PasskeyRegistrationFailed";

export class LeftPageSignal extends Context.Service<
  LeftPageSignal,
  {
    readonly raisedIfPageLeft: <A, E, R>(
      request: Effect.Effect<A, E, R>,
      outcomeOf: (response: A) => Option.Option<LeftPageOutcome>,
    ) => Effect.Effect<A, E, R>;
    readonly raised: Stream.Stream<LeftPageOutcome>;
    readonly enteredPage: Effect.Effect<void>;
  }
>()("shared/LeftPageSignal") {
  static readonly layer = Layer.effect(
    LeftPageSignal,
    Effect.map(PubSub.unbounded<LeftPageOutcome>(), (outcomes) => {
      let enteredPages = 0;
      return {
        raisedIfPageLeft: (request, outcomeOf) =>
          Effect.suspend(() => {
            const enteredBeforeRequest = enteredPages;
            return Effect.tap(request, (response) =>
              enteredPages === enteredBeforeRequest
                ? Effect.void
                : Option.match(outcomeOf(response), {
                    onNone: () => Effect.void,
                    onSome: (outcome) => PubSub.publish(outcomes, outcome),
                  }),
            );
          }).pipe(Effect.uninterruptible),
        raised: Stream.fromPubSub(outcomes),
        enteredPage: Effect.sync(() => {
          enteredPages += 1;
        }),
      };
    }),
  );
}
