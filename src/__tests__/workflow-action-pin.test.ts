import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { CHECKS } from "../../scripts/checks";
import { REPO_ROOT, workflowFileNames } from "./config-invariant-helpers";
import { compositeAction, stepsOf, workflowFile } from "./workflow-file";
import { readRepoFile, repoFiles } from "./source-scan";

const actionNames = readdirSync(join(REPO_ROOT, ".github/actions"));

const ACTIONS_IN_THIS_REPO = /uses:\s*\.{1,2}\//;

const PINNED_BY_COMMIT = /^\s*-?\s*uses:\s*\S+@[0-9a-f]{40}\s+#\s*v\S+/;

const isPinned = (line: string) => ACTIONS_IN_THIS_REPO.test(line) || PINNED_BY_COMMIT.test(line);

test("CI と image の bun install は、install script を走らせない (ADR-0009 §C)", () => {
  const installs = [
    "Dockerfile",
    "scripts/build-production-tree.sh",
    "scripts/checks.ts",
    ...workflowFileNames().map((name) => `.github/workflows/${name}`),
    ...actionNames.map((name) => `.github/actions/${name}/action.yml`),
  ].flatMap((path) => readRepoFile(path).match(/^(?!\s*#).*\bbun install (?=-).*$/gm) ?? []);
  expect(installs.length).toBeGreaterThan(5);
  expect(installs.filter((line) => !line.includes("--ignore-scripts"))).toEqual([]);
});

describe("GitHub Actions が使う物の版", () => {
  test("action は、40 桁の commit と版の comment で固定する (ADR-0009 §A)", () => {
    const uses = [
      ...workflowFileNames().map((name) => `.github/workflows/${name}`),
      ...actionNames.map((name) => `.github/actions/${name}/action.yml`),
    ].flatMap((path) =>
      readRepoFile(path)
        .split("\n")
        .filter((line) => /^\s*-?\s*uses:/.test(line)),
    );
    expect(uses.length).toBeGreaterThan(20);
    expect(uses.filter((line) => !isPinned(line))).toEqual([]);
    expect(isPinned("      - uses: actions/checkout@v4")).toBe(false);
  });

  test("Bun の版は、setup-bun を呼ぶどの step も、Dockerfile の版と同じ文字列で書き、手元の Bun もその版である (引用符で囲まないと、YAML が 1.10 を 1.1 と読む)", () => {
    const [, pinned = ""] =
      /^FROM .*oven\/bun:(\d+\.\d+)\b/m.exec(readRepoFile("Dockerfile")) ?? [];
    const setups = [
      ...workflowFileNames().flatMap((name) => stepsOf(workflowFile(name))),
      ...actionNames.flatMap((name) => compositeAction(name).runs.steps),
    ].filter(({ uses }) => uses?.startsWith("oven-sh/setup-bun@"));
    expect(setups.length).toBeGreaterThan(5);
    expect(new Set(setups.map((step) => step.with?.["bun-version"]))).toEqual(new Set([pinned]));
    expect(`${Bun.version}.`).toStartWith(`${pinned}.`);
  });

  test("shellcheck の対象は git の一覧から取り、dir を列挙しない (新しい dir の script が検査から漏れる)", () => {
    expect(CHECKS.shellcheck.command).toBe("git ls-files '*.sh' | xargs shellcheck");
  });
});

test("workflow・action・script は、apt を呼ばない (配布元が詰まると、CI が何分も止まる)", () => {
  const files = repoFiles(".github", "*.sh", "package.json", "scripts/checks.ts");
  const callsApt = (text: string) => /--with-deps\b|\binstall-deps\b|\bapt(-get)?\s/.test(text);
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((path) => callsApt(readRepoFile(path)))).toEqual([]);
  expect(callsApt("bunx playwright install --with-deps chromium")).toBe(true);
});

test("e2e の browser の用意は、Playwright の browser のほかに何も取ってこない (日本語フォントを GitHub から取っていた時は、配布元の 503 で e2e が落ちた。フォントが無いと文字が細く描かれ、はみ出しの検査が甘くなる)", () => {
  const script = readRepoFile("e2e/install-browser.sh");
  expect(script).not.toMatch(/\b(curl|wget|https?:)/);
  expect(script).toContain("e2e/fonts/NotoSansJP-Regular.otf");
});
