import { afterEach, describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { isoWeekOf, matrixNamesOf, reportOf, type Run, summaryOf } from "../../scripts/ci-wait";
import { REPO_ROOT } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";
import { workflowFile } from "./workflow-file";

const NOW = new Date("2026-12-28T01:23:00Z");
const STARTED_AT = "2026-12-28T00:00:00Z";
const NAMES = {
  inMatrix: ["check", "lint"],
  reported: ["check", "lint"],
  required: ["check", "lint"],
};

const after = (seconds: number) =>
  new Date(Date.parse(STARTED_AT) + seconds * 1000).toISOString().replace(".000Z", "Z");

const runWaiting = (seconds: number, over: Partial<Run> = {}): Run => ({
  url: `https://example.com/runs/${seconds}`,
  startedAt: STARTED_AT,
  jobs: [
    { name: "check", startedAt: after(5), completedAt: after(20) },
    { name: "lint", startedAt: after(5), completedAt: after(seconds) },
  ],
  ...over,
});

const FAST = Array.from({ length: 100 }, (_, index) => runWaiting(31 + (index % 10)));
const bodyOf = (runs: readonly Run[], alreadyListed: readonly string[] = []) =>
  reportOf(runs, NAMES, NOW).bodyKnowing(new Set(alreadyListed));
const keysOf = (runs: readonly Run[], names = NAMES) =>
  reportOf(runs, names, NOW).findings.map(({ key }) => key);

describe("CI の待ち時間の数え方", () => {
  test("1 から 100 秒の 100 回なら、p50・p90・p99・最大は 50・90・99・100 秒である", () => {
    const seconds = Array.from({ length: 100 }, (_, index) => 100 - index);
    expect(summaryOf(seconds)).toEqual({ p50: 50, p90: 90, p99: 99, max: 100 });
  });

  test("待ち時間は workflow の開始から最後の job の終わりまで、job の実行はその job の開始から終わりまでである", () => {
    const body = bodyOf([runWaiting(40)]);
    expect(body).toContain("| **待ち時間** | 40 | 40 | 40 | 40 |");
    expect(body).toContain("| `check` の実行 | 15 | 15 | 15 | 15 |");
  });

  test("今の matrix の job がそろわない run は数えない (job の割り方を替えた直後に、旧い形の遅い run で知らせない)", () => {
    const [check] = runWaiting(900).jobs;
    if (check === undefined) throw new Error("job が無い");
    const body = bodyOf([runWaiting(900, { jobs: [check] }), runWaiting(40)]);
    expect(body).toContain("run 1 回");
    expect(body).toContain("| **待ち時間** | 40 | 40 | 40 | 40 |");
  });
});

describe("CI の待ち時間の知らせ", () => {
  test("p99 が線の 49.5 秒までなら知らせず、超えたらその週の key で知らせる", () => {
    expect(keysOf(FAST)).toEqual([]);
    expect(keysOf([...FAST.slice(0, 99), runWaiting(400)])).toEqual([]);
    expect(keysOf([...FAST.slice(0, 98), runWaiting(400), runWaiting(400)])).toEqual([
      "over-2026-W53",
    ]);
  });

  test("その週に知らせた key は、線の下に戻っても本文に残し、翌週は残さない (残さないと、上下するたびに知らせる)", () => {
    expect(bodyOf(FAST, ["over-2026-W53"])).toContain("知らせた物: over-2026-W53");
    expect(bodyOf(FAST, ["over-2026-W52"])).toContain("知らせた物: なし");
  });

  test("数えられる run が無くても、必須の検査との食い違いは知らせる", () => {
    expect(keysOf([], { ...NAMES, required: ["check"] })).toEqual(["not-required-lint"]);
  });

  test("matrix に在って必須でない検査と、必須なのに CI が報告しない検査を知らせる", () => {
    expect(
      keysOf(FAST, {
        ...NAMES,
        reported: ["check", "lint", "docker"],
        required: ["check", "docker", "old, 2"],
      }),
    ).toEqual(["not-required-lint", "not-reported-old; 2"]);
  });

  test.each([
    ["2026-12-28T00:00:00Z", "2026-W53"],
    ["2027-01-03T23:59:59Z", "2026-W53"],
    ["2027-01-04T00:00:00Z", "2027-W01"],
  ])("%s の週は %s である (年の境目でも、月曜から日曜までが同じ key になる)", (date, week) => {
    expect(isoWeekOf(new Date(date))).toBe(week);
  });
});

test("今の ci.yml が報告する検査は matrix の job だけである", () => {
  const { inMatrix, reported } = matrixNamesOf(readRepoFile(".github/workflows/ci.yml"));
  expect(inMatrix).toContain("test --shard=1/2");
  expect(reported).toEqual([...inMatrix]);
});

test("旧い名前を報告する job の名前は、報告する検査にだけ入る", () => {
  const { inMatrix, reported } = matrixNamesOf(`
jobs:
  check:
    strategy:
      matrix:
        check: [lint]
  old:
    strategy:
      matrix:
        name: [docker]
`);
  expect(inMatrix).toEqual(["lint"]);
  expect(reported).toEqual(["lint", "docker"]);
});

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

const Written = Schema.Struct({ body: Schema.String });

const reportingTo = async (issues: readonly { number: number; body: string }[]) => {
  const { inMatrix } = matrixNamesOf(readRepoFile(".github/workflows/ci.yml"));
  const jobsUntil = (seconds: number) => ({
    jobs: inMatrix.map((name) => ({ name, started_at: after(5), completed_at: after(seconds) })),
  });
  const run = (id: number, over: { attempt?: number; from?: string }) => ({
    id,
    html_url: `https://example.com/${id}`,
    run_attempt: over.attempt ?? 1,
    conclusion: "success",
    run_started_at: STARTED_AT,
    repository: { full_name: "owner/repo" },
    head_repository: { full_name: over.from ?? "owner/repo" },
  });
  const answers = new Map<string, unknown>([
    ["/issues?labels=ci-wait&state=open&per_page=100", issues],
    ["/branches/main", { protection: { required_status_checks: { contexts: ["check"] } } }],
    ["/actions/runs/7/jobs?per_page=100", jobsUntil(40)],
    ["/actions/runs/8/jobs?per_page=100", jobsUntil(900)],
    ["/actions/runs/9/jobs?per_page=100", jobsUntil(900)],
    [
      "/actions/workflows/ci.yml/runs?status=success&per_page=100&page=1",
      { workflow_runs: [run(7, {}), run(8, { attempt: 2 }), run(9, { from: "someone/fork" })] },
    ],
  ]);
  const writes: { readonly request: string; readonly body: string }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      const path = `${pathname.replace("/repos/owner/repo", "")}${search}`;
      if (request.method === "GET") {
        return Response.json(answers.get(path) ?? { workflow_runs: [] });
      }
      const { body } = Schema.decodeUnknownSync(Written)(await request.json());
      writes.push({ request: `${request.method} ${path}`, body });
      return Response.json({}, { status: 201 });
    },
  });
  stops.push(() => void server.stop(true));
  const child = Bun.spawn(["bun", "scripts/ci-wait.ts"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      GITHUB_API_URL: `http://localhost:${server.port}`,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_TOKEN: "t",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await child.exited).toBe(0);
  return writes;
};

const requestsOf = (writes: Awaited<ReturnType<typeof reportingTo>>) =>
  writes.map(({ request }) => request);

test("issue が無ければ 1 つ作り、もう一度流しても、増やさず、書き換えず、知らせない。流し直した run と fork からの run は数えない (fork の run は、job の名前と長さを外の人が決められる)", async () => {
  const created = await reportingTo([]);
  const body = created[0]?.body ?? "";
  expect(requestsOf(created)).toEqual(["POST /issues"]);
  expect(body).toContain("run 1 回");
  expect(body).toContain("| **待ち時間** | 40 | 40 | 40 | 40 |");
  expect(await reportingTo([{ number: 3, body }])).toEqual([]);
});

test("前に知らせていない物がある時は、1 回 comment し、本文を書き換える", async () => {
  expect(requestsOf(await reportingTo([{ number: 3, body: "知らせた物: なし" }]))).toEqual([
    "POST /issues/3/comments",
    "PATCH /issues/3",
  ]);
});

test("workflow は main でだけ毎日と手動で走り、書ける権限は issues だけである", () => {
  const { on, jobs } = workflowFile("ci-wait.yml");
  expect(Object.keys(on ?? {}).toSorted()).toEqual(["schedule", "workflow_dispatch"]);
  expect(Object.values(jobs).map((job) => [job.if, job.permissions])).toEqual([
    ["github.ref == 'refs/heads/main'", { actions: "read", contents: "read", issues: "write" }],
  ]);
});
