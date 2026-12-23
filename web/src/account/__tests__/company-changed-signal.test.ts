import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Exit, Fiber, Stream } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { CompanyChangedSignal } from "../company-changed-signal";

type Answer = Exit.Exit<Readonly<{ changed: boolean }>, "rejected">;

const CHANGED: Answer = Exit.succeed({ changed: true });
const UNCHANGED: Answer = Exit.succeed({ changed: false });
const REJECTED: Answer = Exit.fail("rejected");

type Sent = Readonly<{ answer: Answer; leftPage: boolean }>;

const sendEach = (sent: ReadonlyArray<Sent>) =>
  runScoped(
    Effect.gen(function* () {
      const signal = yield* CompanyChangedSignal;
      let raised = 0;
      yield* Effect.forkScoped(
        Stream.runForEach(signal.raised, () =>
          Effect.sync(() => {
            raised += 1;
          }),
        ),
      );
      const exits: Array<Exit.Exit<unknown, unknown>> = [];
      let answeredRequests = 0;
      for (const { answer, leftPage } of sent) {
        const response = Deferred.makeUnsafe<Readonly<{ changed: boolean }>, "rejected">();
        const request = Deferred.await(response).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              answeredRequests += 1;
            }),
          ),
        );
        const command = yield* Effect.forkScoped(
          signal.raisedIfPageLeft(request, ({ changed }) => changed),
        );
        yield* arrived;
        if (leftPage) {
          yield* signal.enteredPage;
          command.interruptUnsafe();
          yield* arrived;
        }
        yield* Deferred.done(response, answer);
        exits.push(yield* Fiber.await(command));
      }
      yield* arrived;
      return { raised, exits, answeredRequests };
    }).pipe(Effect.provide(CompanyChangedSignal.layer)),
  );

describe("page を離れた後に届いた、事業所を変えた成功の知らせ", () => {
  test("page を離れても要求は中断せず、届いた成功を 1 回知らせる", async () => {
    const { raised, answeredRequests, exits } = await sendEach([
      { answer: CHANGED, leftPage: true },
    ]);
    expect({ raised, answeredRequests }).toEqual({ raised: 1, answeredRequests: 1 });
    expect(exits.map(Exit.hasInterrupts)).toEqual([true]);
  });

  test("2 回離れた後の成功は 2 回知らせる", async () => {
    const { raised } = await sendEach([
      { answer: CHANGED, leftPage: true },
      { answer: CHANGED, leftPage: true },
    ]);
    expect(raised).toBe(2);
  });

  test("別の page を離れた後に始めた要求の成功は、その page を離れていなければ知らせない", async () => {
    const { raised } = await sendEach([
      { answer: REJECTED, leftPage: true },
      { answer: CHANGED, leftPage: false },
    ]);
    expect(raised).toBe(0);
  });

  test("page を離れていない成功は知らせず、応答をそのまま返す", async () => {
    const { raised, exits } = await sendEach([{ answer: CHANGED, leftPage: false }]);
    expect(raised).toBe(0);
    expect(exits).toEqual([CHANGED]);
  });

  test("page を離れていない失敗と、離れた後の失敗は知らせない", async () => {
    const { raised } = await sendEach([
      { answer: REJECTED, leftPage: false },
      { answer: REJECTED, leftPage: true },
    ]);
    expect(raised).toBe(0);
  });

  test("page を離れた後でも、事業所を変えていない応答は知らせない", async () => {
    const { raised } = await sendEach([{ answer: UNCHANGED, leftPage: true }]);
    expect(raised).toBe(0);
  });
});
