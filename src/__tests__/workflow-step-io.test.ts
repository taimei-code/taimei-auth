import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { stageFacts } from "../../infra/stage-facts";
import { ciStep } from "../../scripts/ci-script";
import { PLAN } from "../../scripts/dependabot-plan";
import { COLLECT_MATERIAL } from "../../scripts/dependabot-material";
import { DECIDE_MERGE } from "../../scripts/dependabot-merge";
import { NOTIFY_JUDGEMENT } from "../../scripts/dependabot-notify";
import { LIST_CHANGES } from "../../scripts/dependabot-repair-changes";
import { CHECK_REPAIR } from "../../scripts/dependabot-repair-check";
import { COMMIT_REPAIR } from "../../scripts/dependabot-repair-commit";
import { COLLECT_REPAIR_MATERIAL } from "../../scripts/dependabot-repair-material";
import { NOTIFY_REPAIR } from "../../scripts/dependabot-repair-notify";
import { decodeUnknownRecord, tempDirs } from "./config-invariant-helpers";
import { REPO_ROOT } from "./source-scan";
import { compositeAction, jobsIn, workflows, type WorkflowStep } from "./workflow-file";

const CI_STEPS = {
  "scripts/dependabot-material.ts": COLLECT_MATERIAL,
  "scripts/dependabot-merge.ts": DECIDE_MERGE,
  "scripts/dependabot-notify.ts": NOTIFY_JUDGEMENT,
  "scripts/dependabot-plan.ts": PLAN,
  "scripts/dependabot-repair-changes.ts": LIST_CHANGES,
  "scripts/dependabot-repair-check.ts": CHECK_REPAIR,
  "scripts/dependabot-repair-commit.ts": COMMIT_REPAIR,
  "scripts/dependabot-repair-material.ts": COLLECT_REPAIR_MATERIAL,
  "scripts/dependabot-repair-notify.ts": NOTIFY_REPAIR,
};

const DEPENDABOT_SCRIPT = /\bbun (scripts\/dependabot-[\w-]+\.ts)/g;
const SHELL_OUTPUT = /echo "([\w-]+)=.*>> "\$GITHUB_OUTPUT"/g;
const PIPED_TO_OUTPUT = '| tee -a "$GITHUB_OUTPUT"';

const scriptsRunBy = ({ run = "" }: WorkflowStep) =>
  [...run.matchAll(DEPENDABOT_SCRIPT)].map(([, path = ""]) => path);

const declarationOf = (path: string) => Object.entries(CI_STEPS).find(([key]) => key === path)?.[1];

const jobs = jobsIn(workflows());

const scriptSteps = jobs.flatMap(({ at, job }) =>
  (job.steps ?? []).flatMap((step) =>
    scriptsRunBy(step).map((script) => ({ at: `${at} ${script}`, script, step })),
  ),
);

const outputsOf = (step: WorkflowStep): ReadonlyArray<string> => [
  ...[...(step.run ?? "").matchAll(SHELL_OUTPUT)].map(([, key = ""]) => key),
  ...(step.run?.startsWith("bun infra/stage-facts.ts ") === true
    ? Object.keys(stageFacts("production"))
    : []),
  ...scriptsRunBy(step).flatMap((script) => declarationOf(script)?.returns ?? []),
];

const scopes = [
  ...jobs.map(({ at, job }) => ({ at, body: job, steps: job.steps ?? [] })),
  ...["gate-deploy", "prepare-staging"].map((name) => {
    const { steps } = compositeAction(name).runs;
    return { at: `actions/${name}`, body: steps, steps };
  }),
];

const referencesIn = (value: unknown, context: "steps" | "needs") =>
  [
    ...JSON.stringify(value).matchAll(
      new RegExp(`\\b${context}\\.([\\w-]+)\\.outputs\\.([\\w-]+)`, "g"),
    ),
  ].map(([reference, source = "", key = ""]) => ({ reference, source, key }));

describe("workflow と dependabot の script の受け渡しは、script の宣言と一致する", () => {
  test("workflow が起こす script はどれも宣言を持ち、宣言はどれも workflow が使う", () => {
    expect([...new Set(scriptSteps.map(({ script }) => script))].toSorted()).toEqual(
      Object.keys(CI_STEPS).toSorted(),
    );
  });

  test("step の env は、script が受ける値を過不足なく渡す", () => {
    expect(scriptSteps.map(({ at, step }) => [at, Object.keys(step.env ?? {}).toSorted()])).toEqual(
      scriptSteps.map(({ at, script }) => [
        at,
        Object.keys(declarationOf(script)?.receives ?? {}).toSorted(),
      ]),
    );
  });

  test("値を返す script の step だけが、pipefail の付く bash で出力を GITHUB_OUTPUT に足す", () => {
    const wired = scriptSteps.map(({ at, step }) => [
      at,
      step.run?.includes(PIPED_TO_OUTPUT) === true && step.shell === "bash",
    ]);
    expect(wired).toEqual(
      scriptSteps.map(({ at, script }) => [at, (declarationOf(script)?.returns.length ?? 0) > 0]),
    );
  });

  test("steps.<id>.outputs.<鍵> は、同じ job か action の step の、run が書く鍵か script が返す鍵を指す (無い鍵は空文字になって黙って通る)", () => {
    const dangling = scopes.flatMap(({ at, body, steps }) =>
      referencesIn(body, "steps")
        .filter(({ source, key }) => {
          const step = steps.find(({ id }) => id === source);
          return step === undefined || (step.run !== undefined && !outputsOf(step).includes(key));
        })
        .map(({ reference }) => `${at}: ${reference}`),
    );
    expect(dangling).toEqual([]);
  });

  test("needs.<job>.outputs.<鍵> は、その job が outputs に並べた鍵を指す", () => {
    const dangling = jobs.flatMap(({ at, workflow, job }) =>
      referencesIn(job, "needs")
        .filter(({ source, key }) => {
          const outputs = workflow.jobs[source]?.["outputs"] ?? {};
          return !Object.hasOwn(decodeUnknownRecord(outputs), key);
        })
        .map(({ reference }) => `${at}: ${reference}`),
    );
    expect(dangling).toEqual([]);
  });
});

describe("ciStep は、受ける値が足りないか、返す値が 1 行に収まらなければ、名前を挙げて落ちる", () => {
  const newDir = tempDirs();
  const runIn = async (command: ReadonlyArray<string>, values: Record<string, string>) => {
    const child = Bun.spawn(["bun", "--no-env-file", ...command], {
      cwd: newDir("workflow-step-io-"),
      env: { PATH: process.env.PATH ?? "", ...values },
      stdout: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return { stdout, exitCode };
  };
  const probe = `
    import { ciStep } from ${JSON.stringify(join(REPO_ROOT, "scripts/ci-script.ts"))};
    await ciStep({ receives: { GIVEN: "required", EMPTY: "mayBeEmpty" }, returns: ["first", "second"] })
      .run(async ({ GIVEN, EMPTY }) => ({ second: EMPTY, first: GIVEN }));
  `;
  const runProbe = (values: Record<string, string>) => runIn(["--eval", probe], values);

  test("受けた値を渡し、返した record を宣言の順の 鍵=値 で書く", async () => {
    expect(await runProbe({ GIVEN: "a", EMPTY: "" })).toEqual({
      stdout: "first=a\nsecond=\n",
      exitCode: 0,
    });
  });

  test("返す鍵を 1 つでも書き忘れるか、宣言に無い鍵を返すと、型エラーになる (typecheck で検査する)", () => {
    const step = ciStep({ receives: {}, returns: ["first", "second"] });
    const forgetting = () =>
      // @ts-expect-error second を返すのか、undefined なのかを書いていない
      step.run(async () => ({ first: "a" }));
    const inventing = () =>
      // @ts-expect-error third は宣言に無い
      step.run(async () => ({ first: "a", second: undefined, third: "c" }));
    expect([forgetting, inventing]).toHaveLength(2);
  });

  test.each(["a\nsecond=forged", "a\r\nsecond=forged", "a\rsecond=forged"])(
    "返した値に改行 (%j) があると、どの鍵も書かずに、鍵の名前を挙げて落ちる (GITHUB_OUTPUT の次の行は、別の鍵になる)",
    async (forged) => {
      const { stdout, exitCode } = await runProbe({ GIVEN: forged, EMPTY: "" });
      expect(exitCode).toBe(1);
      expect(stdout).toStartWith("::error::");
      expect(stdout).toContain("返す値 first に改行がある");
      expect(stdout).not.toContain("forged");
    },
  );

  test.each<[string, Record<string, string>, string]>([
    ["渡されていない", { GIVEN: "a" }, "環境変数 EMPTY が渡されていない"],
    ["空でよい値も渡されていない", { EMPTY: "" }, "環境変数 GIVEN が渡されていない"],
    ["required が空", { GIVEN: "", EMPTY: "" }, "環境変数 GIVEN が空"],
  ])("%sなら、body を呼ばずに落ちる", async (_, values, message) => {
    const { stdout, exitCode } = await runProbe(values);
    expect(exitCode).toBe(1);
    expect(stdout).toStartWith("::error::");
    expect(stdout).toContain(message);
  });

  test.each(
    Object.entries(CI_STEPS).flatMap(([script, { receives }]) => {
      const [first] = Object.keys(receives);
      return first === undefined ? [] : [[script, first] as const];
    }),
  )("%s は、値の無い環境で %s が無いと落ちる", async (script, first) => {
    const { stdout, exitCode } = await runIn([join(REPO_ROOT, script)], {});
    expect(exitCode).toBe(1);
    expect(stdout).toContain(`環境変数 ${first} が渡されていない`);
  });
});
