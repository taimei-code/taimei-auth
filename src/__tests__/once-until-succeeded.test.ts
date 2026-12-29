import { describe, expect, test } from "bun:test";
import { onceUntilSucceeded } from "../once-until-succeeded";

const countedOnce = (outcomes: ("succeed" | "fail")[]) => {
  const calls = { count: 0 };
  const once = onceUntilSucceeded(async () => {
    const outcome = outcomes[calls.count] ?? "succeed";
    calls.count += 1;
    if (outcome === "fail") throw new Error(`run ${calls.count} failed`);
  });
  return { calls, once };
};

describe("onceUntilSucceeded は、run が成功するまでの呼び出しを 1 本にまとめる", () => {
  test.each([
    ["成功", "succeed", "fulfilled"],
    ["失敗", "fail", "rejected"],
  ] as const)(
    "同時に呼んだ呼び手は 1 回の run を共有し、その%sをすべて受ける",
    async (_, outcome, status) => {
      const { calls, once } = countedOnce([outcome]);

      const results = await Promise.allSettled(Array.from({ length: 10 }, () => once()));

      expect(calls.count).toBe(1);
      expect(results.map((result) => result.status)).toEqual(
        Array.from({ length: 10 }, () => status),
      );
    },
  );

  test("成功した後は run を呼び直さない", async () => {
    const { calls, once } = countedOnce(["succeed"]);

    await once();
    await once();

    expect(calls.count).toBe(1);
  });

  test("失敗した呼び出しは失敗を返し、次の呼び出しで run をやり直す", async () => {
    const { calls, once } = countedOnce(["fail", "succeed"]);

    await expect(once()).rejects.toThrow("run 1 failed");
    await once();

    expect(calls.count).toBe(2);
  });
});
