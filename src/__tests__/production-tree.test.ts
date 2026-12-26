import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECKS } from "../../scripts/checks";
import { NON_PRODUCTION_DIRS, REPO_ROOT } from "./config-invariant-helpers";
import { grepFiles, readRepoFile } from "./source-scan";
import { stepsOf, workflowFile, type WorkflowFile } from "./workflow-file";

const PRODUCTION_TREE_SCRIPT = "scripts/build-production-tree.sh";
const PRODUCTION_TREE_DIR = `\${{ runner.temp }}/production-tree`;
const BUILD_THE_TREE = `${PRODUCTION_TREE_SCRIPT} "${PRODUCTION_TREE_DIR}"`;
const ONLY_THE_HEAD_OF_MAIN_OF_THIS_REPOSITORY =
  "(github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main') || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository && github.event.workflow_run.head_sha == github.sha)";
const ONLY_ON_MAIN = "github.ref == 'refs/heads/main'";

const stepsRunning = (workflow: WorkflowFile, command: string) =>
  stepsOf(workflow).filter((step) => step.run?.includes(command));

const treeBuilds = (workflow: WorkflowFile) => stepsRunning(workflow, BUILD_THE_TREE).length;

const directoriesRunning = (workflow: WorkflowFile, command: string) =>
  stepsRunning(workflow, command).map((step) => step["working-directory"]);

const jobConditions = (workflow: WorkflowFile) => Object.values(workflow.jobs).map((job) => job.if);

describe("本番は本番以外の code が無い tree からだけ build する", () => {
  test("除外する dir の一覧は 1 つの script にだけあり、本番以外の dir 3 つだけを持つ", () => {
    expect(
      grepFiles("EXCLUDED_FROM_PRODUCTION=\\(", ["scripts", ".github"], {
        include: ["*.sh", "*.yml"],
      }),
    ).toEqual([PRODUCTION_TREE_SCRIPT]);
    const script = readRepoFile(PRODUCTION_TREE_SCRIPT);
    const excluded = /EXCLUDED_FROM_PRODUCTION=\(([^)]*)\)/.exec(script)?.[1] ?? "";

    expect(excluded.split(/\s+/).filter(Boolean).sort()).toEqual(NON_PRODUCTION_DIRS.toSorted());
  });

  test("workflow は作業ツリーから tree を作る --worktree を渡さない (CI と deploy は commit から build する)", () => {
    expect(
      grepFiles("build-production-tree\\.sh.*--worktree", [".github"], {
        include: ["*.yml", "*.yaml", "*.sh"],
      }),
    ).toEqual([]);
  });

  test("tree の元に HEAD と --worktree 以外を渡すと、dir を作る前に usage で止まる", () => {
    const parent = mkdtempSync(join(tmpdir(), "production-tree-"));
    const treeDir = join(parent, "tree");
    try {
      const result = Bun.spawnSync(
        ["bash", join(REPO_ROOT, PRODUCTION_TREE_SCRIPT), treeDir, "--work-tree"],
        { stdout: "pipe", stderr: "pipe" },
      );

      expect(result.exitCode).toBe(2);
      expect(result.stderr.toString()).toStartWith("usage:");
      expect(existsSync(treeDir)).toBe(false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("PR の CI は除外した tree で本番を build する", () => {
    expect(CHECKS.productionTree.command).toContain(`bash ${PRODUCTION_TREE_SCRIPT} `);
  });

  test("deploy は、この repository の main への push の CI が成功し、その時にその commit が main の先頭にある時と、main からの手動の起動だけで走る", () => {
    expect(jobConditions(workflowFile("deploy.yml"))).toEqual([
      ONLY_THE_HEAD_OF_MAIN_OF_THIS_REPOSITORY,
      ONLY_THE_HEAD_OF_MAIN_OF_THIS_REPOSITORY,
    ]);
  });

  test("deploy は除外した tree で build して upload し、checkout では web を build しない", () => {
    const deploy = workflowFile("deploy.yml");
    const gates = stepsOf(deploy, "deploy").filter(
      ({ uses }) => uses === "./.github/actions/gate-deploy",
    );

    expect(treeBuilds(deploy)).toBe(1);
    expect(gates.map((step) => step.with)).toMatchObject([
      { stage: "production", directory: PRODUCTION_TREE_DIR, smoke: "public" },
    ]);
    expect(stepsRunning(deploy, "bun run build:web")).toEqual([]);
  });

  test("本番を 100% で出す workflow (DO の追加・改名・削除) は人が main から起動し、deploy と交互に走らず、除外した tree の中で alchemy を起動する", () => {
    const full = workflowFile("deploy-production-full.yml");
    const alchemy = stepsRunning(full, "alchemy deploy infra/alchemy.run.ts --stage production");

    expect(Object.keys(full.on ?? {})).toEqual(["workflow_dispatch"]);
    expect(jobConditions(full)).toEqual([ONLY_ON_MAIN]);
    expect(full.concurrency?.group).toBe("deploy-production");
    expect(treeBuilds(full)).toBe(1);
    expect(alchemy.map((step) => [step["working-directory"], step.env?.DEPLOY_MODE])).toEqual([
      [PRODUCTION_TREE_DIR, "full"],
    ]);
  });

  test("drift の検出は、毎日の schedule と人の起動で main から走り、除外した tree の中で alchemy と Worker の設定の比較を起動する", () => {
    const drift = workflowFile("iac-drift.yml");

    expect(Object.keys(drift.on ?? {}).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(jobConditions(drift)).toEqual([ONLY_ON_MAIN]);
    expect(treeBuilds(drift)).toBe(1);
    for (const script of ["infra/check-drift.ts production", "infra/check-worker.ts production"]) {
      expect(directoriesRunning(drift, script)).toEqual([PRODUCTION_TREE_DIR]);
    }
  });
});

test("CI は、読み取りだけの権限で、main では commit ごとに並んで最後まで流れ、同じ PR の古い run だけが打ち切られる (main で group を共有すると、前の run を待ち、続けて merge した時に待っている run が取り消される)", () => {
  const ci = workflowFile("ci.yml");

  expect(ci.concurrency).toEqual({
    group: `ci-\${{ github.event_name == 'pull_request' && github.ref || github.sha }}`,
    "cancel-in-progress": `\${{ github.event_name == 'pull_request' }}`,
  });
  expect(ci.permissions).toEqual({ contents: "read" });
  expect(Object.values(ci.jobs).filter(({ concurrency }) => concurrency !== undefined)).toEqual([]);
});
