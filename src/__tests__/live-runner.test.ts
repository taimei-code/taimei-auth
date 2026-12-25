import { expect, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { unreachableReason, withSpy } from "./live-runner";

test("withSpy の use の中では呼び出しを読め、終わると元の関数に戻る (Bun の mockRestore は mock.calls も空にするので、読めるのは restore の前だけ)", async () => {
  const target = { greet: (name: string) => `hello ${name}` };
  const original = target.greet;
  const spy = spyOn(target, "greet");

  const calls = await Effect.runPromise(
    withSpy(
      () => spy,
      () =>
        Effect.sync(() => {
          target.greet("a");
          return spy.mock.calls.length;
        }),
    ),
  );

  expect([calls, spy.mock.calls.length]).toEqual([1, 0]);
  expect(target.greet).toBe(original);
});

const refused = Object.assign(new AggregateError([]), { code: "ECONNREFUSED" });

test.each([
  [
    "drizzle と pg が包んだ失敗は、cause の code",
    new Error("Failed query", { cause: refused }),
    "ECONNREFUSED",
  ],
  [
    "code が文字列でない失敗は、さらに cause の code",
    Object.assign(new Error("wrapper", { cause: refused }), { code: undefined }),
    "ECONNREFUSED",
  ],
  ["code も cause も無ければ、失敗そのもの", new Error("boom"), "Error: boom"],
])("DB に繋がらない時の原因は、%sを出す", (_, error, reason) => {
  expect(unreachableReason(error)).toBe(reason);
});
