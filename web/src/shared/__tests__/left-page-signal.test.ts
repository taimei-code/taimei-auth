import { describe, expect } from "bun:test";
import { Deferred, Effect, Exit, Fiber, Option, Stream } from "effect";

import { it, passes } from "./screen";
import { LeftPageSignal } from "../left-page-signal";

type Answer = Exit.Exit<Readonly<{ changed: boolean }>, "rejected">;

const CHANGED: Answer = Exit.succeed({ changed: true });
const UNCHANGED: Answer = Exit.succeed({ changed: false });
const REJECTED: Answer = Exit.fail("rejected");

type Sent = readonly [answer: Answer, leftPage: boolean];

const LEFT_CHANGED: Sent = [CHANGED, true];
const LEFT_UNCHANGED: Sent = [UNCHANGED, true];
const LEFT_REJECTED: Sent = [REJECTED, true];
const STAYED_CHANGED: Sent = [CHANGED, false];
const STAYED_REJECTED: Sent = [REJECTED, false];

const outcomeOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.hasInterrupts(exit) ? "中断" : Exit.isSuccess(exit) ? exit.value : "失敗";

const sendEach = (sent: ReadonlyArray<Sent>) =>
  Effect.gen(function* () {
    const signal = yield* LeftPageSignal;
    let raised = 0;
    yield* Effect.forkScoped(
      Stream.runForEach(signal.raised, () =>
        Effect.sync(() => {
          raised += 1;
        }),
      ),
    );
    const exits: Array<Exit.Exit<unknown, unknown>> = [];
    for (const [answer, leftPage] of sent) {
      const response = Deferred.makeUnsafe<Readonly<{ changed: boolean }>, "rejected">();
      const request = Deferred.await(response);
      const command = yield* Effect.forkScoped(
        signal.raisedIfPageLeft(request, ({ changed }) =>
          changed ? Option.some("CompanyChanged") : Option.none(),
        ),
      );
      yield* passes(0);
      if (leftPage) {
        yield* signal.enteredPage;
        command.interruptUnsafe();
        yield* passes(0);
      }
      yield* Deferred.done(response, answer);
      exits.push(yield* Fiber.await(command));
    }
    yield* passes(0);
    return { raised, exits };
  }).pipe(Effect.provide(LeftPageSignal.layer));

describe("page を離れた後に届いた、事業所を変えた成功の知らせ", () => {
  it.each<[string, number, ReadonlyArray<Sent>]>([
    ["page を離れた成功", 1, [LEFT_CHANGED]],
    ["2 回離れた後の成功", 2, [LEFT_CHANGED, LEFT_CHANGED]],
    ["離れていない成功", 0, [STAYED_CHANGED]],
    ["別の page を離れた後に始めて、離れていない成功", 0, [LEFT_REJECTED, STAYED_CHANGED]],
    ["失敗", 0, [STAYED_REJECTED, LEFT_REJECTED]],
    ["離れた後の、事業所を変えていない応答", 0, [LEFT_UNCHANGED]],
  ])(
    "%sは決まった回数だけ知らせ、要求は中断せず、離れていなければ応答をそのまま返す",
    function* ([, times, sent]) {
      const { raised, exits } = yield* sendEach(sent);
      expect(raised).toBe(times);
      expect(exits.map(outcomeOf)).toEqual(
        sent.map(([answer, leftPage]) => (leftPage ? "中断" : outcomeOf(answer))),
      );
    },
  );
});
