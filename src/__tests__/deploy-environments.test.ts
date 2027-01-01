import { describe, expect, test } from "bun:test";
import { Predicate } from "effect";
import { indexOfStepRunning, workflowFileNames } from "./config-invariant-helpers";
import { compositeAction, stepsOf, workflowFile, type WorkflowFile } from "./workflow-file";

const DEPLOY_WORKFLOWS = [
  "deploy.yml",
  "deploy-production-full.yml",
  "deploy-staging-full.yml",
  "iac-drift.yml",
];

type Named = readonly [string, WorkflowFile];

const workflows = (): Named[] => workflowFileNames().map((name) => [name, workflowFile(name)]);

const jobsIn = (entries: readonly Named[]) =>
  entries.flatMap(([name, workflow]) =>
    Object.entries(workflow.jobs).map(([jobName, job]) => ({ at: `${name}#${jobName}`, job })),
  );

const jobsWithEnvironment = (environment: string) =>
  jobsIn(workflows())
    .filter(({ job }) => job.environment === environment)
    .map(({ at }) => at)
    .sort();

const hasSecrets = (value: unknown) => JSON.stringify(value ?? {}).includes("secrets.");

const deployEntries = (entries: readonly Named[]) =>
  entries.filter(([name]) => DEPLOY_WORKFLOWS.includes(name));

const jobsUsingSecretsWithoutEnvironment = (entries: readonly Named[]) =>
  jobsIn(deployEntries(entries))
    .filter(({ job }) => hasSecrets(job) && job.environment === undefined)
    .map(({ at }) => at);

const placesWithSecretsInSharedEnv = (entries: readonly Named[]) => [
  ...deployEntries(entries)
    .filter(([, workflow]) => hasSecrets(workflow.env))
    .map(([name]) => name),
  ...jobsIn(deployEntries(entries))
    .filter(({ job }) => hasSecrets(job.env))
    .map(({ at }) => at),
];

const TOKEN_FROM_SECRETS = `\${{ secrets.CLOUDFLARE_API_TOKEN }}`;

const PREPARE_STAGING = "./.github/actions/prepare-staging";
const GATE_DEPLOY = "./.github/actions/gate-deploy";

const deploy = () => workflowFile("deploy.yml");
const stagingFull = () => workflowFile("deploy-staging-full.yml");

const expectInOrder = (indexes: readonly number[]) => {
  expect(Math.min(...indexes)).toBeGreaterThanOrEqual(0);
  expect(indexes).toEqual(indexes.toSorted((a, b) => a - b));
};

describe("本番の secret を読める job は、本番の deploy の job に限る (collaborator が 1 人なので、承認者ではなく試験で止める)", () => {
  test("Environment production を持つ job は、本番の deploy・本番を 100% で出す deploy・drift の検出だけ", () => {
    expect(jobsWithEnvironment("production")).toEqual([
      "deploy-production-full.yml#deploy",
      "deploy.yml#deploy",
      "iac-drift.yml#drift",
    ]);
  });

  test("Environment staging を持つ job は、staging の deploy だけ", () => {
    expect(jobsWithEnvironment("staging")).toEqual([
      "deploy-staging-full.yml#deploy",
      "deploy.yml#staging",
    ]);
  });

  test("deploy の workflow で secret を参照する job は、どれも Environment を持つ (repo 全体の secret を読まない)", () => {
    expect(jobsUsingSecretsWithoutEnvironment(workflows())).toEqual([]);
  });

  test("Environment を持たずに step や job の env で secret を参照する deploy の job は、報告される", () => {
    const leaking: Named = [
      "deploy.yml",
      {
        jobs: {
          step: { steps: [{ run: `echo \${{ secrets.DATABASE_URL }}` }] },
          env: { env: { TOKEN: TOKEN_FROM_SECRETS }, steps: [] },
        },
      },
    ];
    expect(jobsUsingSecretsWithoutEnvironment([leaking])).toEqual([
      "deploy.yml#step",
      "deploy.yml#env",
    ]);
  });
});

describe("本番の token は、使う step にだけ渡す (依存の install と build の step に見せない)", () => {
  test("deploy の workflow は、workflow と job の env に secret を置かない", () => {
    expect(placesWithSecretsInSharedEnv(workflows())).toEqual([]);
  });

  test("workflow や job の env に secret を置いた deploy の workflow は、報告される", () => {
    const leaking: Named = [
      "iac-drift.yml",
      {
        env: { TOKEN: TOKEN_FROM_SECRETS },
        jobs: { drift: { environment: "production", env: { TOKEN: TOKEN_FROM_SECRETS } } },
      },
    ];
    expect(placesWithSecretsInSharedEnv([leaking])).toEqual([
      "iac-drift.yml",
      "iac-drift.yml#drift",
    ]);
  });
});

describe("本番の deploy は、staging の deploy が通った時だけ進む", () => {
  test("本番の job は staging の job を待ち、同時に走らない", () => {
    const { staging, deploy: production } = deploy().jobs;
    expect(production?.needs).toBe("staging");
    expect(production?.concurrency?.group).toBe("deploy-production");
    expect(staging?.concurrency?.group).toBe("deploy-staging");
  });

  test("手動の起動に入力欄が無い (staging を飛ばす経路を作らない)", () => {
    expect(Predicate.hasProperty(deploy().on?.workflow_dispatch, "inputs")).toBe(false);
  });
});

describe("staging を 100% で出す手動の workflow は、本番の DO の migration と同じ形で、staging の deploy と交互に走らない", () => {
  test("人が main から起動し、staging の deploy と同じ concurrency の group を持つ", () => {
    const workflow = stagingFull();
    expect(Object.keys(workflow.on ?? {})).toEqual(["workflow_dispatch"]);
    expect(workflow.jobs.deploy?.if).toBe("github.ref == 'refs/heads/main'");
    expect(workflow.jobs.deploy?.concurrency?.group).toBe("deploy-staging");
  });

  test("staging の準備、100% の deploy、Access つきの smoke の順に走る", () => {
    const steps = stepsOf(stagingFull(), "deploy");
    expectInOrder([
      steps.findIndex(({ uses }) => uses === PREPARE_STAGING),
      indexOfStepRunning(steps, "alchemy deploy infra/alchemy.run.ts --stage staging"),
      indexOfStepRunning(steps, "scripts/preview-smoke.sh"),
    ]);
  });
});

describe("本番を 100% で出す手動の workflow も、新しい code を出す前に migration を流す", () => {
  test("本番の build、migrate、100% の deploy の順に走る", () => {
    const steps = stepsOf(workflowFile("deploy-production-full.yml"), "deploy");

    expectInOrder(
      [
        "scripts/build-production-tree.sh",
        "db:migrate",
        "alchemy deploy infra/alchemy.run.ts --stage production",
      ].map((fragment) => indexOfStepRunning(steps, fragment)),
    );
  });
});

describe("staging の準備は、2 つの deploy の経路が同じ手順を使う", () => {
  test("staging の準備は、bundle の build、印の表の確認、migrate、本番以外の表の準備の順に走る (印の無い DB には migrate も流さない)", () => {
    const { steps } = compositeAction("prepare-staging").runs;
    expectInOrder(
      [
        "scripts/build-staging-bundle.sh",
        "testing/check-staging-database.ts",
        "db:migrate",
        "testing/prepare-staging-database.ts",
      ].map((fragment) => indexOfStepRunning(steps, fragment)),
    );
  });

  test("main の push の staging の job も、0% で出して確かめる deploy の前に同じ準備を使う", () => {
    const steps = stepsOf(deploy(), "staging");
    expectInOrder(
      [PREPARE_STAGING, GATE_DEPLOY].map((action) =>
        steps.findIndex(({ uses }) => uses === action),
      ),
    );
  });
});

describe("0% で出して確かめる deploy は、staging と本番で同じ action を使い、差は入力の値だけ", () => {
  test("action は alchemy を入力の dir (既定は checkout) で起動し、smoke の方式を入力で受け、Access の入力は必須にしない", () => {
    const { inputs, runs } = compositeAction("gate-deploy");
    const stepRunning = (fragment: string) => runs.steps[indexOfStepRunning(runs.steps, fragment)];

    expect(inputs.directory).toMatchObject({ required: false, default: "." });
    expect([inputs["access-client-id"], inputs["access-client-secret"]]).toEqual([
      { required: false },
      { required: false },
    ]);
    expect(stepRunning("alchemy deploy")?.["working-directory"]).toBe(`\${{ inputs.directory }}`);
    expect(stepRunning("preview-smoke.sh")?.run?.trimEnd()).toEndWith('"$SMOKE"');
    expect(stepRunning("preview-smoke.sh")?.env?.SMOKE).toBe(`\${{ inputs.smoke }}`);
  });

  test("staging の 2 つの deploy の経路は Access の service token つきで smoke する", () => {
    const gate = stepsOf(deploy(), "staging").find(({ uses }) => uses === GATE_DEPLOY);
    const full = stepsOf(stagingFull(), "deploy");

    expect(gate?.with?.smoke).toBe("access");
    expect(full[indexOfStepRunning(full, "preview-smoke.sh")]?.run).toEndWith(" access");
  });
});
