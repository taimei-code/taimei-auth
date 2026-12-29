import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Layer, Logger } from "effect";
import { TestClock } from "effect/testing";
import {
  FEATURE_FLAGS_BINDING,
  FeatureFlags,
  type FlagContext,
  flagContextOf,
  flagshipFeatureFlags,
} from "../feature-flags";

type Call = {
  readonly defaultValue: boolean;
  readonly context: FlagshipEvaluationContext | undefined;
};

const bindingAnswering = (
  answer: () => Promise<Omit<FlagshipEvaluationDetails<boolean>, "flagKey">>,
) => {
  const calls: Call[] = [];
  const binding = {
    getBooleanDetails: (
      flagKey: string,
      defaultValue: boolean,
      context: FlagshipEvaluationContext | undefined,
    ) => {
      calls.push({ defaultValue, context });
      return answer().then((details) => ({ flagKey, ...details }));
    },
  };
  return { calls, env: { [FEATURE_FLAGS_BINDING]: binding } };
};

const evaluate = async (
  env: Parameters<typeof flagshipFeatureFlags>[0],
  context: FlagContext = {},
) => {
  let warnings = 0;
  const countWarnings = Logger.make((options) => {
    if (options.logLevel === "Warn") warnings++;
  });
  const value = await Effect.runPromise(
    FeatureFlags.use((flags) => flags.isOn("example", context)).pipe(
      Effect.forkChild,
      Effect.tap(() => TestClock.adjust("2 seconds")),
      Effect.flatMap(Fiber.join),
      Effect.provide(
        Layer.mergeAll(flagshipFeatureFlags(env), Logger.layer([countWarnings]), TestClock.layer()),
      ),
    ),
  );
  return { value, warnings };
};

test.each([
  ["actor が無い時は、空", undefined, {}],
  ["現在の事業所が無い actor は、空", { lastUsedCompanyId: null }, {}],
  [
    "現在の事業所がある actor は、companyId だけを持つもの",
    { lastUsedCompanyId: "c1" },
    { companyId: "c1" },
  ],
])("評価の context は、%sになる", (_, actor, context) => {
  expect(flagContextOf(actor)).toEqual(context);
});

describe("Flagship での評価", () => {
  test("評価の context をそのまま、呼び出し側の既定の値は常に off で binding に渡す (無効にした flag が on に倒れない)", async () => {
    const { calls, env } = bindingAnswering(async () => ({ value: true }));

    await evaluate(env);
    await evaluate(env, { companyId: "c1" });

    expect(calls).toEqual([
      { defaultValue: false, context: {} },
      { defaultValue: false, context: { companyId: "c1" } },
    ]);
  });

  test.each([true, false])(
    "flag が無い (FLAG_NOT_FOUND) と、返した値 (%p) によらず off にし、warning を出さない",
    async (value) => {
      const { env } = bindingAnswering(async () => ({ value, errorCode: "FLAG_NOT_FOUND" }));
      expect(await evaluate(env)).toEqual({ value: false, warnings: 0 });
    },
  );

  test.each([
    ["binding の呼び出しが失敗する", () => Promise.reject(new Error("flagship is down"))],
    ["binding の評価が 2 秒たっても終わらない", () => new Promise<never>(() => {})],
    [
      "FLAG_NOT_FOUND 以外の errorCode が返る",
      async () => ({ value: true, errorCode: "TYPE_MISMATCH" }),
    ],
  ])("%sと、off にして warning を出す", async (_, answer) => {
    const { env } = bindingAnswering(answer);
    expect(await evaluate(env)).toEqual({ value: false, warnings: 1 });
  });
});
