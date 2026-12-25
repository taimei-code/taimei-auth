import { expect, test } from "bun:test";
import { differingOperationLines } from "../../infra/check-drift";

const CI_OUTPUT = [
  "[12:00:00.123] INFO (#1): Plan: 1 to update",
  "[12:00:00.124] INFO (#1): [Auth] update (renamed from Worker)",
  "[12:00:00.125] INFO (#1): [Auth/KV_STORE] noop",
  "[12:00:00.126] INFO (#1): [Hyperdrive] noop (remote)",
];

test.each([
  [
    "noop と unchanged 以外の操作の行を差として報告する",
    [
      "Plan: 1 to update",
      "[Auth] update",
      "[Auth/KV_STORE] noop",
      "  [Secrets] unchanged",
      "[Auth/EXTRA] create",
    ],
    ["[Auth] update", "[Auth/EXTRA] create"],
  ],
  [
    "noop と unchanged だけなら、差を報告しない",
    ["[Auth] noop", "[Secrets] unchanged", "no changes"],
    [],
  ],
  ["差が無い時の no changes は、差を報告しない", ["Plan: no changes"], []],
  [
    "CI の非対話の出力で、行の前に付く Effect の log の時刻と level を外して操作を読む",
    CI_OUTPUT,
    ["[Auth] update"],
  ],
  [
    "fiber の番号を付けずに出す log の行は、時刻と level を外して読み、warning の文を差に数えない",
    [
      "[21:23:01.961] WARN: alchemy 2.0.0-beta.90 is available (you're on 2.0.0-beta.85). Run `bun add alchemy@2.0.0-beta.90` to upgrade.",
      "[21:23:05.505] INFO: Plan: no changes",
      "[21:23:05.505] INFO: [Auth] noop",
      "[21:23:05.505] INFO: [Auth/KV_STORE] noop",
      "[21:23:05.505] INFO: [Secrets] noop",
    ],
    [],
  ],
  [
    "fiber の番号を付けずに出す操作の行のうち、noop と unchanged 以外を差として報告する",
    ["[21:23:05.505] INFO: Plan: 1 to update", "[21:23:05.505] INFO: [Auth] update"],
    ["[Auth] update"],
  ],
])("alchemy の plan と drift の出力: %s", (_, output, differences) => {
  expect(differingOperationLines(output.join("\n"))).toEqual(differences);
});

test("操作の行も no changes も無い出力は、alchemy の出力の形が変わったとみなして失敗する (黙って通さない)", () => {
  expect(() => differingOperationLines("Unexpected output format")).toThrow();
});
