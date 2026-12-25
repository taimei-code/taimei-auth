import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { runInBackground, withWaitUntil } from "../background";
import { recordSentry } from "./sentry-recorder";

describe("runInBackground は effect を切り離して走らせ、完了の Promise を waitUntil に渡す", () => {
  const sentry = recordSentry();

  const settled = async (effect: Effect.Effect<unknown>) => {
    const collected: Promise<unknown>[] = [];
    await withWaitUntil(
      (promise) => void collected.push(promise),
      () => Effect.runPromise(runInBackground(effect)),
    );
    await Promise.all(collected);
    return collected.length;
  };

  test("成功した処理は、waitUntil に渡した 1 件の完了までに走り切り、Sentry に何も残さない", async () => {
    let ran = false;

    expect(await settled(Effect.sync(() => void (ran = true)))).toBe(1);

    expect([ran, sentry.exceptions]).toEqual([true, []]);
  });

  test("型の無い例外で落ちても呼び出しは成功し、waitUntil に渡した 1 件の完了までに Sentry に warning が 1 件残る", async () => {
    const defect = new Error("切り離した処理で例外");

    expect(await settled(Effect.die(defect))).toBe(1);

    expect(sentry.warnings()).toEqual([
      [defect, { level: "warning", tags: { component: "background" } }],
    ]);
  });

  test("中断された処理は落ちたのではないので、Sentry に何も残さない", async () => {
    await settled(Effect.interrupt);

    expect(sentry.exceptions).toEqual([]);
  });
});

// @ts-expect-error 失敗し得る effect は、切り離して走らせる runInBackground に渡せない
const _runsFailingEffect = runInBackground(Effect.fail("boom" as const));
