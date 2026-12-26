import { ok as ensure } from "node:assert";
import { readFileSync } from "node:fs";
import { fieldOf, runReport } from "./ci-script";
import { githubRepository, syncLabeledIssue } from "./github-issue";

const TARGET_P99_SECONDS = 49.5;
const COUNTED_RUNS = 100;
const RUNS_PER_PAGE = 100;
const PAGES_TO_LOOK_AT = 3;
const SLOWEST_SHOWN = 5;
const LISTED_KEYS = /^知らせた物: (.*)$/m;
const NOTHING = "なし";

export type Job = Readonly<{ name: string; startedAt: string; completedAt: string }>;
export type Run = Readonly<{ url: string; startedAt: string; jobs: ReadonlyArray<Job> }>;
export type CheckNames = Readonly<{
  inMatrix: ReadonlyArray<string>;
  reported: ReadonlyArray<string>;
  required: ReadonlyArray<string>;
}>;
type Finding = Readonly<{ key: string; text: string }>;

const secondsBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 1000;

const waitOf = ({ startedAt, jobs }: Run) =>
  Math.max(...jobs.map(({ completedAt }) => secondsBetween(startedAt, completedAt)));

const percentile = (sorted: ReadonlyArray<number>, percent: number) =>
  sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)] ?? 0;

export const summaryOf = (seconds: ReadonlyArray<number>) => {
  const sorted = seconds.toSorted((a, b) => a - b);
  return {
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p99: percentile(sorted, 99),
    max: percentile(sorted, 100),
  };
};

const hasEveryJobOf =
  (inMatrix: ReadonlyArray<string>) =>
  ({ jobs }: Run) =>
    inMatrix.every((name) => jobs.some((job) => job.name === name));

const keyOf = (kind: string, name: string) => `${kind}-${name.replaceAll(",", ";")}`;

export const isoWeekOf = (date: Date) => {
  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
};

const findingsOf = (
  p99: number | undefined,
  { inMatrix, reported, required }: CheckNames,
  now: Date,
): ReadonlyArray<Finding> => [
  ...(p99 !== undefined && p99 > TARGET_P99_SECONDS
    ? [
        {
          key: keyOf("over", isoWeekOf(now)),
          text: `待ち時間の p99 が ${p99} 秒で、線の ${TARGET_P99_SECONDS} 秒を超えた`,
        },
      ]
    : []),
  ...inMatrix
    .filter((name) => !required.includes(name))
    .map((name) => ({
      key: keyOf("not-required", name),
      text: `\`${name}\` は matrix に在るが、branch 保護の必須の検査に無い`,
    })),
  ...required
    .filter((name) => !reported.includes(name))
    .map((name) => ({
      key: keyOf("not-reported", name),
      text: `\`${name}\` は必須の検査だが、\`ci.yml\` は報告しない`,
    })),
];

const row = (name: string, seconds: ReadonlyArray<number>) => {
  const { p50, p90, p99, max } = summaryOf(seconds);
  return `| ${name} | ${p50} | ${p90} | ${p99} | ${max} |`;
};

const waitTable = (counted: ReadonlyArray<Run>, names: CheckNames) => {
  const jobs = counted.flatMap((run) => run.jobs);
  return [
    "| | p50 | p90 | p99 | 最大 |",
    "|---|---|---|---|---|",
    row("**待ち時間**", counted.map(waitOf)),
    ...names.reported.map((reportedName) =>
      row(
        `\`${reportedName}\` の実行`,
        jobs
          .filter(({ name }) => name === reportedName)
          .map(({ startedAt, completedAt }) => secondsBetween(startedAt, completedAt)),
      ),
    ),
    "",
    "遅い順の 5 つ:",
    ...counted
      .toSorted((a, b) => waitOf(b) - waitOf(a))
      .slice(0, SLOWEST_SHOWN)
      .map((run) => `- ${waitOf(run)} 秒 ${run.url}`),
  ];
};

export const reportOf = (runs: ReadonlyArray<Run>, names: CheckNames, now: Date) => {
  const counted = runs.filter(hasEveryJobOf(names.inMatrix)).slice(0, COUNTED_RUNS);
  const p99 = counted.length > 0 ? summaryOf(counted.map(waitOf)).p99 : undefined;
  const findings = findingsOf(p99, names, now);
  const thisWeek = keyOf("over", isoWeekOf(now));
  const bodyKnowing = (alreadyListed: ReadonlySet<string>) => {
    const listed = new Set([
      ...[thisWeek].filter((key) => alreadyListed.has(key)),
      ...findings.map(({ key }) => key),
    ]);
    return [
      `CI の待ち時間を、直近の成功した run ${counted.length} 回から数えた値である (秒)。\`scripts/ci-wait.ts\` が毎日書き換える。`,
      `待ち時間は、workflow の開始から最後の job が終わるまで。流し直した run、fork からの run、今の matrix の job がそろわない run は数えない。線は p99 で ${TARGET_P99_SECONDS} 秒 (ADR-0038)。`,
      "",
      ...(counted.length > 0 ? waitTable(counted, names) : ["数えられる run がまだ無い。"]),
      "",
      "対応が要る物:",
      ...(findings.length > 0 ? findings.map(({ text }) => `- ${text}`) : [`- ${NOTHING}`]),
      "",
      `知らせた物: ${[...listed].join(", ") || NOTHING}`,
    ].join("\n");
  };
  return { bodyKnowing, findings };
};

const listOf = (json: unknown, field: string): ReadonlyArray<unknown> => {
  const list = fieldOf(json, field);
  ensure(Array.isArray(list), `GitHub の応答の ${field} が配列でない`);
  return list;
};

const textOf = (json: unknown, field: string) => {
  const text = fieldOf(json, field);
  ensure(typeof text === "string", `GitHub の応答の ${field} が文字列でない`);
  return text;
};

const namesIn = (strategy: unknown): ReadonlyArray<string> => {
  const matrix = fieldOf(strategy, "matrix");
  ensure(typeof matrix === "object" && matrix !== null, "ci.yml の job に matrix が無い");
  return Object.values(matrix)
    .flat()
    .filter((name): name is string => typeof name === "string");
};

export const matrixNamesOf = (workflow: string) => {
  const jobs = fieldOf(Bun.YAML.parse(workflow), "jobs");
  ensure(typeof jobs === "object" && jobs !== null, "ci.yml に jobs が無い");
  return {
    inMatrix: namesIn(fieldOf(fieldOf(jobs, "check"), "strategy")),
    reported: Object.values(jobs).flatMap((job: unknown) => namesIn(fieldOf(job, "strategy"))),
  };
};

const isFirstAttemptFromThisRepository = (run: unknown) =>
  fieldOf(run, "run_attempt") === 1 &&
  fieldOf(run, "conclusion") === "success" &&
  fieldOf(fieldOf(run, "head_repository"), "full_name") ===
    fieldOf(fieldOf(run, "repository"), "full_name");

const readRuns = async (
  github: ReturnType<typeof githubRepository>,
  inMatrix: ReadonlyArray<string>,
) => {
  const runs: Run[] = [];
  for (let page = 1; page <= PAGES_TO_LOOK_AT; page += 1) {
    const listed = listOf(
      await github(
        "GET",
        `/actions/workflows/ci.yml/runs?status=success&per_page=${RUNS_PER_PAGE}&page=${page}`,
      ),
      "workflow_runs",
    );
    for (const run of listed.filter(isFirstAttemptFromThisRepository)) {
      const id = fieldOf(run, "id");
      ensure(typeof id === "number", "GitHub の run に id が無い");
      const jobs = listOf(await github("GET", `/actions/runs/${id}/jobs?per_page=100`), "jobs");
      runs.push({
        url: textOf(run, "html_url"),
        startedAt: textOf(run, "run_started_at"),
        jobs: jobs.map((job) => ({
          name: textOf(job, "name"),
          startedAt: textOf(job, "started_at"),
          completedAt: textOf(job, "completed_at"),
        })),
      });
      if (runs.filter(hasEveryJobOf(inMatrix)).length === COUNTED_RUNS) return runs;
    }
  }
  return runs;
};

const readRequired = async (github: ReturnType<typeof githubRepository>) => {
  const protection = fieldOf(await github("GET", "/branches/main"), "protection");
  return listOf(fieldOf(protection, "required_status_checks"), "contexts").filter(
    (name) => typeof name === "string",
  );
};

const report = async () => {
  const github = githubRepository();
  const matrix = matrixNamesOf(readFileSync(".github/workflows/ci.yml", "utf8"));
  const runs = await readRuns(github, matrix.inMatrix);
  const names = { ...matrix, required: await readRequired(github) };
  const { bodyKnowing, findings } = reportOf(runs, names, new Date());
  console.log(bodyKnowing(new Set()));
  await syncLabeledIssue(
    { label: "ci-wait", title: "CI の待ち時間", listedKeys: LISTED_KEYS },
    bodyKnowing,
    findings,
    (added) => added.map(({ text }) => `- ${text}`).join("\n"),
  );
};

if (import.meta.main) await runReport(report);
