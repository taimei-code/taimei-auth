import { Context, Effect, Layer, Queue, Stream } from "effect";

export class CompanyChangedSignal extends Context.Service<
  CompanyChangedSignal,
  {
    readonly raisedIfPageLeft: <A, E, R>(
      request: Effect.Effect<A, E, R>,
      isCompanyChanged: (response: A) => boolean,
    ) => Effect.Effect<A, E, R>;
    readonly raised: Stream.Stream<void>;
    readonly enteredPage: Effect.Effect<void>;
  }
>()("account/CompanyChangedSignal") {
  static readonly layer = Layer.effect(
    CompanyChangedSignal,
    Effect.map(Queue.unbounded<void>(), (changed) => {
      let enteredPages = 0;
      return {
        raisedIfPageLeft: (request, isCompanyChanged) =>
          Effect.suspend(() => {
            const enteredBeforeRequest = enteredPages;
            return Effect.tap(request, (response) =>
              isCompanyChanged(response) && enteredPages !== enteredBeforeRequest
                ? Queue.offer(changed, undefined)
                : Effect.void,
            );
          }).pipe(Effect.uninterruptible),
        raised: Stream.fromQueue(changed),
        enteredPage: Effect.sync(() => {
          enteredPages += 1;
        }),
      };
    }),
  );
}
