import { describe, expect, test } from "bun:test";
import { Effect } from "effect";

import { runScoped } from "./effect-ui-runners";
import { answeringFetchWith } from "./replying-spa-http-client";

const answeringFor = (milliseconds: number) =>
  runScoped(
    answeringFetchWith(async () => new Response(null)).pipe(
      Effect.andThen(Effect.promise(() => Bun.sleep(milliseconds))),
    ),
  );

describe("fetch の差し替え", () => {
  test("入れ子に使うと、内側が終わった後は外側の応答に戻り、外側が終わると元の fetch へ戻る", async () => {
    const original = globalThis.fetch;
    const statusOf = Effect.promise(async () => (await fetch("http://localhost")).status);
    const statuses = await runScoped(
      Effect.gen(function* () {
        yield* answeringFetchWith(async () => new Response(null, { status: 201 }));
        const inner = yield* Effect.scoped(
          answeringFetchWith(async () => new Response(null, { status: 202 })).pipe(
            Effect.andThen(statusOf),
          ),
        );
        return [inner, yield* statusOf];
      }),
    );
    expect(statuses).toEqual([202, 201]);
    expect(globalThis.fetch).toBe(original);
  });

  test("同時に使って入れ違いに終わると、先に終わった側が落ち、元の fetch へ戻る", async () => {
    const original = globalThis.fetch;
    const [first, second] = await Promise.allSettled([answeringFor(5), answeringFor(20)]);
    expect(first).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringContaining("入れ違いに重なった") },
    });
    expect(second.status).toBe("fulfilled");
    expect(globalThis.fetch).toBe(original);
  });
});
