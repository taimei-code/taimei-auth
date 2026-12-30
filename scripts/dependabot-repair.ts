import { ok as ensure } from "node:assert";
import { posix } from "node:path";
import { fieldOf } from "./ci-script";
import { answerOf, type Selected, selectedOf } from "./dependabot-review";
import { listOf, textOf } from "./github";

export const REPAIR_APP = "taimei-auth-dependabot-merge[bot]";

export const REPAIRABLE_FILES = [
  "src/**",
  "web/**",
  "db/**",
  "packages/**",
  "testing/**",
  "e2e/**",
  "infra/**",
  "management/**",
  "playwright.config.ts",
  "drizzle.config.ts",
] as const;

export const REPAIRABLE_EXTENSIONS = [".ts", ".tsx", ".css", ".html"] as const;

export const KEPT_FILES = [
  "**/.*",
  "**/.*/**",
  "packages/*/api/**",
  "packages/auth-client/checks/compare-api-copies.ts",
  "testing/__tests__/build-sdk.ts",
  "testing/__tests__/preload.ts",
  "testing/__tests__/worker-database.ts",
  "testing/bundle-server.ts",
  "testing/redirect-hosts-plugin.ts",
  "testing/run-tests.ts",
  "testing/smoke/**",
  "testing/e2e.ts",
  "src/__tests__/dependabot-*",
  "src/__tests__/workflow-*",
  "src/__tests__/fake-github.ts",
  "src/__tests__/config-invariant-helpers.ts",
  "src/__tests__/source-scan.ts",
] as const;

const matches = (patterns: ReadonlyArray<string>, path: string) =>
  patterns.some((pattern) => new Bun.Glob(pattern).match(path));

export const isRepairable = (path: string) =>
  posix.normalize(path) === path &&
  matches(REPAIRABLE_FILES, path) &&
  REPAIRABLE_EXTENSIONS.some((extension) => path.endsWith(extension)) &&
  !matches(KEPT_FILES, path);

export type FailedJob = Readonly<{ id: number; name: string }>;
export type Repair = Selected &
  Readonly<{ branch: string; title: string; jobs: ReadonlyArray<FailedJob> }>;

export const repairOf = (text: string): Repair => {
  const json: unknown = JSON.parse(text);
  return {
    ...selectedOf(json),
    branch: textOf(json, "branch"),
    title: textOf(json, "title"),
    jobs: listOf(json, "jobs").map((job) => {
      const id = fieldOf(job, "id");
      ensure(typeof id === "number", "渡された job に id が無い");
      return { id, name: textOf(job, "name") };
    }),
  };
};

export const holdsClaudeToken = (text: string) => text.includes("sk-ant-");

export const OUTCOMES = ["repaired", "gave_up"] as const;
export type RepairAnswer = Readonly<{
  outcome: (typeof OUTCOMES)[number];
  reasons: ReadonlyArray<string>;
}>;

export const repairAnswerOf = (output: string): RepairAnswer => {
  const { value, reasons } = answerOf("修復", "outcome", OUTCOMES, output);
  return reasons.some(holdsClaudeToken)
    ? { outcome: "gave_up", reasons: ["修復の理由に token の形の文字列があったので、捨てた"] }
    : { outcome: value ?? "gave_up", reasons };
};

const STATUSES = ["added", "modified", "deleted"] as const;
export type Change = Readonly<{
  path: string;
  status: (typeof STATUSES)[number];
  content: Buffer;
}>;

export const encodedChanges = (changes: ReadonlyArray<Change>) =>
  JSON.stringify({
    changes: changes.map((change) => ({
      ...change,
      content: change.content.toString("base64"),
    })),
  });

export const changesOf = (text: string): ReadonlyArray<Change> =>
  listOf(JSON.parse(text), "changes").map((change) => {
    const path = textOf(change, "path");
    const status = STATUSES.find((each) => each === fieldOf(change, "status"));
    ensure(status !== undefined, `${path} の変え方が読めない`);
    return { path, status, content: Buffer.from(textOf(change, "content"), "base64") };
  });

export const readChanges = async (path: string | undefined) => {
  ensure(path !== undefined, "変わった file の一覧の path を渡す");
  return changesOf(await Bun.file(path).text());
};

const TEST_FILE = /(?:^|\/)__tests__\/|\.(?:test|spec|e2e)\.\w+$|^e2e\//;

export const isTestFile = (path: string) => TEST_FILE.test(path);
