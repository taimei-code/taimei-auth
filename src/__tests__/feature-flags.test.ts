import { describe, expect, test } from "bun:test";
import { Effect, Layer, Logger } from "effect";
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
      Effect.provide(Layer.mergeAll(flagshipFeatureFlags(env), Logger.layer([countWarnings]))),
    ),
  );
  return { value, warnings };
};

describe("actor から評価の context を作る", () => {
  test("actor が無い時と、現在の事業所が無い actor は、空の context になる", () => {
    expect([flagContextOf(undefined), flagContextOf({ lastUsedCompanyId: null })]).toEqual([
      {},
      {},
    ]);
  });

  test("現在の事業所がある actor は、companyId だけを持つ context になる", () => {
    expect(flagContextOf({ lastUsedCompanyId: "c1" })).toEqual({ companyId: "c1" });
  });
});

describe("Flagship での評価", () => {
  test("評価の context をそのまま binding に渡す", async () => {
    const { calls, env } = bindingAnswering(async () => ({ value: true }));
    await evaluate(env);
    await evaluate(env, { companyId: "c1" });
    expect(calls.map(({ context }) => context)).toEqual([{}, { companyId: "c1" }]);
  });

  test("呼び出し側の既定の値は常に off で渡す (無効にした flag が on に倒れない)", async () => {
    const { calls, env } = bindingAnswering(async () => ({ value: true }));
    await evaluate(env);
    expect(calls.map(({ defaultValue }) => defaultValue)).toEqual([false]);
  });

  test.each([
    true,
    false,
  ])("flag が無い (FLAG_NOT_FOUND) と、返した値 (%p) によらず off にし、warning を出さない", async (value) => {
    const { env } = bindingAnswering(async () => ({ value, errorCode: "FLAG_NOT_FOUND" }));
    expect(await evaluate(env)).toEqual({ value: false, warnings: 0 });
  });

  test("binding の呼び出しが失敗すると、off にして warning を出す", async () => {
    const { env } = bindingAnswering(() => Promise.reject(new Error("flagship is down")));
    expect(await evaluate(env)).toEqual({ value: false, warnings: 1 });
  });

  test("binding の評価が 2 秒たっても終わらないと、off にして warning を出す", async () => {
    const { env } = bindingAnswering(() => new Promise(() => {}));
    expect(await evaluate(env)).toEqual({ value: false, warnings: 1 });
  });

  test("FLAG_NOT_FOUND 以外の errorCode が返ると、off にして warning を出す", async () => {
    const { env } = bindingAnswering(async () => ({ value: true, errorCode: "TYPE_MISMATCH" }));
    expect(await evaluate(env)).toEqual({ value: false, warnings: 1 });
  });
});
