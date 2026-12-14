import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STAGES } from "../../infra/stages";
import { REPO_ROOT } from "../../src/__tests__/config-invariant-helpers";
import { CONSUMER_ENTRYPOINT_NAME } from "./worker-entry-report";

const CHECK_SCRIPT_PATH = "scripts/check-consumer-entrypoint-export.sh";
const CHECK_SCRIPT = join(REPO_ROOT, CHECK_SCRIPT_PATH);
const STAGING_BUNDLE_SCRIPT = join(REPO_ROOT, "scripts/build-staging-bundle.sh");

const workerDirs: string[] = [];

afterEach(() => {
  for (const dir of workerDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const workerFile = (content: string) => {
  const dir = mkdtempSync(join(tmpdir(), "consumer-entrypoint-export-"));
  workerDirs.push(dir);
  const file = join(dir, "worker.js");
  writeFileSync(file, content);
  return file;
};

const runExportCheck = (...args: string[]) => {
  const result = Bun.spawnSync(["bash", CHECK_SCRIPT, ...args]);
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

describe("名前付き entrypoint の export の検査は、consumer の API を受ける名前付き entrypoint を export しない worker で止める", () => {
  test("検査する名前は、入口が export する名前付き entrypoint の名前と同じ", () => {
    const scriptName = readFileSync(CHECK_SCRIPT, "utf8").match(
      /^consumer_entrypoint_name="([^"]*)"$/m,
    )?.[1];

    expect(scriptName).toBe(CONSUMER_ENTRYPOINT_NAME);
  });

  test.each([
    ["export の文が無い", 'app.get("/health")'],
    ["別の名前だけを export する", "export { KvStore };"],
    [
      "名前付き entrypoint を別の名前にして export する",
      `export { ${CONSUMER_ENTRYPOINT_NAME} as other };`,
    ],
    [
      "名前付き entrypoint の名前を含む別の名前を export する",
      `export { Not${CONSUMER_ENTRYPOINT_NAME} };`,
    ],
  ])("worker が、%s と、0 以外で終わり、検査した file と export しない名前を stderr に出す", (_, worker) => {
    const file = workerFile(worker);

    const result = runExportCheck(file);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(`${file} does not export ${CONSUMER_ENTRYPOINT_NAME}`);
  });

  test.each([
    ["1 行の export の文", `export { ${CONSUMER_ENTRYPOINT_NAME} };`],
    [
      "wrangler が出す形の、複数行で別の名前に付け替えた export の文",
      `export {\n  KvStore2 as KvStore,\n  ${CONSUMER_ENTRYPOINT_NAME}2 as ${CONSUMER_ENTRYPOINT_NAME},\n  worker_default as default\n};`,
    ],
  ])("worker が、%s で名前付き entrypoint を export すると、0 で終わる", (_, worker) => {
    expect(runExportCheck(workerFile(worker)).exitCode).toBe(0);
  });
});

describe("名前付き entrypoint の export の検査は、検査できない時に通さない", () => {
  test("file を渡さないと、使い方を出して 0 以外で終わる", () => {
    const result = runExportCheck();

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("usage:");
  });

  test("file が無いと、0 以外で終わる", () => {
    const result = runExportCheck(join(tmpdir(), "consumer-entrypoint-export-missing.js"));

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("is missing or empty");
  });

  test("file が 0 byte だと、0 以外で終わる", () => {
    expect(runExportCheck(workerFile("")).exitCode).not.toBe(0);
  });
});

describe("staging の bundle を作る script は、名前付き entrypoint の export を検査して終わる", () => {
  const lastLineOf = (file: string) => readFileSync(file, "utf8").trimEnd().split("\n").at(-1);

  test("最後の行は、staging の stage の entry の file を検査する", () => {
    const stagingEntryFromRepoRoot = STAGES.staging.entry.replace(/^\.\//, "");

    expect(lastLineOf(STAGING_BUNDLE_SCRIPT)).toBe(
      `bash ${CHECK_SCRIPT_PATH} ${stagingEntryFromRepoRoot}`,
    );
  });
});
