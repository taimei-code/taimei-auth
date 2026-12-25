import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Record } from "effect";
import {
  diagnosticsOf,
  REPO_ROOT,
  typecheckProject,
} from "../../src/__tests__/config-invariant-helpers";
import { FEATURE_FLAG_REGISTRY } from "../../src/feature-flag-registry";
import {
  TEST_FLAG_REGISTRY,
  UNREGISTERED_FLAG,
} from "../../src/__tests__/test-feature-flag-registry";

const REGISTERED_FLAGS = Record.keys(TEST_FLAG_REGISTRY);

const PRODUCTION_FLAGS: readonly string[] = Record.keys(FEATURE_FLAG_REGISTRY);

const switches = (receiver: string, flag: string) => {
  const name = JSON.stringify(flag);
  return [
    `${receiver}.on(${name});`,
    `${receiver}.off(${name});`,
    `${receiver}.onlyFor(${name}, ["listed"]);`,
  ];
};

const fakeSwitches = (flag: string) => [
  ...switches("fake", flag),
  `fake.remove(${JSON.stringify(flag)});`,
];

const helperSwitches = (flag: string) => switches("helper", flag);

const gates = (flag: string) => [`gate(${JSON.stringify(flag)});`];

const PROBED_CALLS = [
  ...fakeSwitches(UNREGISTERED_FLAG),
  ...helperSwitches(UNREGISTERED_FLAG),
  ...gates(UNREGISTERED_FLAG),
  ...REGISTERED_FLAGS.flatMap((flag) => [...fakeSwitches(flag), ...gates(flag)]),
  ...PRODUCTION_FLAGS.flatMap(helperSwitches),
];

const typecheckProbedCalls = () => {
  const header = [
    `import type { FeatureFlagSwitches } from ${JSON.stringify(join(REPO_ROOT, "e2e/helpers"))};`,
    `import { featureGatesOf } from ${JSON.stringify(join(REPO_ROOT, "src/feature-flag-contract"))};`,
    `import { TEST_FLAG_REGISTRY } from ${JSON.stringify(join(REPO_ROOT, "src/__tests__/test-feature-flag-registry"))};`,
    `import { fakeFlagshipWith } from ${JSON.stringify(join(REPO_ROOT, "testing/feature-flags"))};`,
    `declare const helper: FeatureFlagSwitches;`,
    `const gate = featureGatesOf(TEST_FLAG_REGISTRY);`,
    `export const switchEveryFlag = () => {`,
    `  const fake = fakeFlagshipWith(TEST_FLAG_REGISTRY);`,
  ];
  const { output } = typecheckProject({
    prefix: "feature-flag-names-",
    files: { "fixture.ts": [...header, ...PROBED_CALLS, "};", ""].join("\n") },
    tsconfig: {
      extends: join(REPO_ROOT, "testing/tsconfig.json"),
      include: ["fixture.ts", join(REPO_ROOT, "worker-configuration.d.ts")],
    },
  });
  const codesByLine = new Map<number, string[]>();
  for (const { location, severity, code } of diagnosticsOf(output)) {
    if (location?.file === "fixture.ts" && severity === "error") {
      codesByLine.set(location.line, [...(codesByLine.get(location.line) ?? []), code]);
    }
  }
  const lineOf = (index: number) => header.length + index + 1;
  const callLines = new Set(PROBED_CALLS.map((_, index) => lineOf(index)));
  if ([...codesByLine.keys()].some((line) => !callLines.has(line))) {
    throw new Error(`fixture の切り替えの呼び出しの外に型のエラーがある:\n${output}`);
  }
  return new Map(PROBED_CALLS.map((call, index) => [call, codesByLine.get(lineOf(index)) ?? []]));
};

let probed: Map<string, string[]> | undefined;

const errorCodesByCall = (calls: readonly string[]) => {
  const codesByCall = (probed ??= typecheckProbedCalls());
  return calls.map((call) => [call, codesByCall.get(call)]);
};

describe("フィーチャーフラグの名前を受ける関数は、registry に登録した名前だけを受ける", () => {
  test.each([
    [
      "偽物の全体 on、全体 off、事業所だけ on、flag を無くす関数に、登録していない名前",
      fakeSwitches(UNREGISTERED_FLAG),
      ["TS2345"],
    ],
    [
      "E2E の fixture の切り替えに、本番の registry に無い名前",
      helperSwitches(UNREGISTERED_FLAG),
      ["TS2345"],
    ],
    ["endpoint を守る宣言に、登録していない名前", gates(UNREGISTERED_FLAG), ["TS2769"]],
    [
      "偽物の切り替えの関数と endpoint を守る宣言に、registry にあるどの名前",
      REGISTERED_FLAGS.flatMap((flag) => [...fakeSwitches(flag), ...gates(flag)]),
      [],
    ],
    [
      "E2E の fixture の切り替えに、本番の registry にあるどの名前",
      PRODUCTION_FLAGS.flatMap(helperSwitches),
      [],
    ],
  ])(
    "%sを渡した時の型検査の結果は、呼び出しごとに決まった error code になる",
    (_, calls, codes) => {
      expect(errorCodesByCall(calls)).toEqual(calls.map((call) => [call, codes]));
    },
    60_000,
  );
});
