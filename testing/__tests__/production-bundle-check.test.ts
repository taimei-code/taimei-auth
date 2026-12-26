import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { DEV_HOME_PATH, TESTING_PATH } from "@taimei-code/auth-client-non-production";
import {
  NON_PRODUCTION_SCRIPT_FILE,
  NON_PRODUCTION_STYLESHEET_FILE,
} from "../../web/non-production/assets";
import { CONSUMER_ENTRYPOINT_NAME } from "./worker-entry-report";
import { STAGES } from "../../infra/stages";
import {
  indexOfStepRunning,
  readWorkflow,
  REPO_ROOT,
  tempDirs,
  UnknownRecord,
} from "../../src/__tests__/config-invariant-helpers";
import { readRepoFile } from "../../src/__tests__/source-scan";

type Files = Record<string, string>;

const EXPORT_CHECK = "scripts/check-consumer-entrypoint-export.sh";

const newDir = tempDirs();
const dirOf = (files: Files) => newDir("production-bundle-", files);

const webDistDir = (files: Files = {}) =>
  dirOf({ "index.html": "<!doctype html>", "assets/index-abc.js": "spa", ...files });

const run = (script: string, ...args: string[]) => {
  const result = Bun.spawnSync(["bash", join(REPO_ROOT, script), ...args]);
  const stdout = result.stdout.toString();
  return { exitCode: result.exitCode, stdout, output: `${stdout}${result.stderr.toString()}` };
};

const runBundleCheck = (...args: string[]) => run("scripts/check-production-bundle.sh", ...args);

const exporting = (body: string) => `${body}\nexport { ${CONSUMER_ENTRYPOINT_NAME} };`;
const HEALTHY = exporting('app.get("/health")');
const worker = (body: string) => ({ "worker.js": exporting(body) });
const spa = (content: string) => ({ "assets/index-abc.js": content });
const NOT_EXPORTED = `does not export ${CONSUMER_ENTRYPOINT_NAME}`;

const STOPPED: ReadonlyArray<readonly [string, Files, Files, string]> = [
  ["worker に試験 API の path", worker(`app.post("${TESTING_PATH}/x")`), {}, "worker.js\n"],
  [
    "ほかの module に試験 API の path",
    { "worker.js": HEALTHY, "extra.mjs": `export const path = "${TESTING_PATH}";` },
    {},
    "extra.mjs\n",
  ],
  ["worker に開発者ホームの path", worker(`app.get("${DEV_HOME_PATH}")`), {}, "worker.js\n"],
  ["web に開発者ホームの path", worker(""), spa(`fetch("${DEV_HOME_PATH}")`), "index-abc.js\n"],
  [
    "worker に本番以外の redirect 先の host",
    worker("/^auth\\.taimei-code\\.(com|localhost)$|^localhost$/"),
    {},
    "a non-production redirect host",
  ],
  [
    "web に本番以外の redirect 先の host",
    worker(""),
    spa("auth.taimei-code.localhost"),
    "a non-production redirect host",
  ],
  [
    "worker に送ったメールの記録の行",
    worker('console.log("[TEST] Magic Link for " + email + ": " + url)'),
    {},
    "the log line of a sent email",
  ],
  [
    "web に本番以外の画面の script",
    worker(""),
    { [NON_PRODUCTION_SCRIPT_FILE]: "x" },
    `${NON_PRODUCTION_SCRIPT_FILE}\n`,
  ],
  [
    "web に本番以外の画面の stylesheet",
    worker(""),
    { [NON_PRODUCTION_STYLESHEET_FILE]: "x" },
    `${NON_PRODUCTION_STYLESHEET_FILE}\n`,
  ],
  ["export の文が無い", { "worker.js": 'app.get("/health")' }, {}, NOT_EXPORTED],
  ["別の名前だけの export", { "worker.js": "export { KvStore };" }, {}, NOT_EXPORTED],
  [
    "名前付き entrypoint を別の名前にした export",
    { "worker.js": `export { ${CONSUMER_ENTRYPOINT_NAME} as other };` },
    {},
    NOT_EXPORTED,
  ],
  [
    "名前付き entrypoint の名前を含む別の名前の export",
    { "worker.js": `export { Not${CONSUMER_ENTRYPOINT_NAME} };` },
    {},
    NOT_EXPORTED,
  ],
  ["worker.js が無い", { "README.md": "wrangler output" }, {}, "worker.js is missing or empty"],
  ["worker.js が 0 byte", { "worker.js": "" }, {}, "worker.js is missing or empty"],
  ["web の index.html が空", worker(""), { "index.html": "" }, "index.html is missing or empty"],
];

describe("本番の bundle の検査", () => {
  test.each(STOPPED)("%s なら、deploy を止めて理由を出す", (_, bundle, web, reported) => {
    const result = runBundleCheck(dirOf(bundle), webDistDir(web));

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain(reported);
  });

  test.each([
    [
      "実行されない source map だけが試験 API の path を含む",
      { "worker.js": HEALTHY, "worker.js.map": `{"sourcesContent":["${TESTING_PATH}"]}` },
    ],
    [
      "wrangler が出す形の、複数行で付け替えた export の文を持つ",
      {
        "worker.js": `export {\n  KvStore2 as KvStore,\n  ${CONSUMER_ENTRYPOINT_NAME}2 as ${CONSUMER_ENTRYPOINT_NAME},\n  worker_default as default\n};`,
      },
    ],
  ])("本番だけの bundle は、%s 時も通して OK を出す", (_, bundle) => {
    expect(runBundleCheck(dirOf(bundle), webDistDir())).toMatchObject({
      exitCode: 0,
      stdout: `OK: production bundle has no ${TESTING_PATH} or ${DEV_HOME_PATH}\n`,
    });
  });

  test("読めない file を含む dir は、通さない", () => {
    const dir = dirOf({ "worker.js": HEALTHY, "chunk.js": "" });
    chmodSync(join(dir, "chunk.js"), 0o000);

    expect(runBundleCheck(dir, webDistDir()).exitCode).not.toBe(0);
  });

  test("開発者ホームの module を bundle すると止める (bun test の中の Bun.build は web/ の file の拡張子の無い相対 import を解決できないので、別の process の bun build で bundle する)", () => {
    const dir = dirOf({});
    const bundled = join(dir, "worker.js");
    const entry = join(REPO_ROOT, "testing/dev-home.ts");
    const built = Bun.spawnSync(["bun", "build", entry, "--outfile", bundled, "--target", "bun"]);
    writeFileSync(bundled, exporting(readFileSync(bundled, "utf8")));

    const result = runBundleCheck(dir, webDistDir());

    expect([built.exitCode, result.exitCode]).toEqual([0, 1]);
    expect(result.output).toContain("FATAL: production bundle contains /");
  });
});

describe("検査の script は、検査の対象を受け取れない時に通さない", () => {
  test.each([
    ["bundle の dir が無い", "scripts/check-production-bundle.sh", [], "usage:"],
    ["web の build の dir が無い", "scripts/check-production-bundle.sh", [tmpdir()], "usage:"],
    ["export を見る file が無い", EXPORT_CHECK, [], "usage:"],
    [
      "export を見る file が存在しない",
      EXPORT_CHECK,
      ["/no-such-worker.js"],
      "is missing or empty",
    ],
    ["export を見る file が 0 byte", EXPORT_CHECK, ["/dev/null"], "is missing or empty"],
  ])("%s 時は、理由を出して 0 以外で終わる", (_, script, args, reported) => {
    const result = run(script, ...args);

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain(reported);
  });
});

const WorkflowStep = Schema.StructWithRest(
  Schema.Struct({
    run: Schema.optionalKey(Schema.String),
    uses: Schema.optionalKey(Schema.String),
  }),
  [UnknownRecord],
);

const DeployWorkflow = Schema.Struct({
  jobs: Schema.Struct({ deploy: Schema.Struct({ steps: Schema.Array(WorkflowStep) }) }),
});

describe("deploy は、本番の状態を変える前に本番の bundle を検査する", () => {
  test.each([
    [
      "除外した tree で本番を build する script",
      "scripts/build-production-tree.sh",
      "bash scripts/check-production-bundle.sh production-bundle web/dist",
    ],
    [
      "staging の bundle を作る script",
      "scripts/bundle-staging.sh",
      `bash ${EXPORT_CHECK} ${STAGES.staging.entry.replace(/^\.\//, "")}`,
    ],
    [
      "staging の deploy が呼ぶ script",
      "scripts/build-staging-bundle.sh",
      "bash scripts/bundle-staging.sh",
    ],
  ])("%s は、検査を最後の行で流す", (_, script, check) => {
    const lines = readRepoFile(script).trimEnd().split("\n");

    expect(lines.at(-1)).toBe(check);
  });

  test("本番の build は dry-run で出した bundle を検査する", () => {
    expect(readRepoFile("scripts/build-production-tree.sh")).toContain(
      "bunx wrangler versions upload --dry-run --outdir production-bundle",
    );
  });

  test("その build の step は migrations と本番の gate の前にあり、失敗を無視する設定・条件・env を持たず、secret を参照しない", () => {
    const { steps } = readWorkflow("deploy.yml", DeployWorkflow).jobs.deploy;
    const buildSteps = steps.filter((step) =>
      step.run?.includes("scripts/build-production-tree.sh"),
    );
    const build = indexOfStepRunning(steps, "scripts/build-production-tree.sh");

    expect(build).toBeGreaterThanOrEqual(0);
    expect(build).toBeLessThan(indexOfStepRunning(steps, "db:migrate"));
    expect(build).toBeLessThan(
      steps.findIndex((step) => step.uses === "./.github/actions/gate-deploy"),
    );
    expect(buildSteps.map((step) => Object.keys(step).sort())).toEqual([["name", "run"]]);
    expect(buildSteps.some((step) => step.run?.includes("secrets."))).toBe(false);
  });
});
