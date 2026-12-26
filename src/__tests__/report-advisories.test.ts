import { afterEach, describe, expect, test } from "bun:test";
import { CHECKS } from "../../scripts/checks";
import { ignoredBy, parseAudit, renderBody } from "../../scripts/report-advisories";
import { readPackageJson, REPO_ROOT, workflowFileNames } from "./config-invariant-helpers";
import { stepsOf, workflowFile } from "./workflow-file";
import { readRepoFile } from "./source-scan";

const REPOSITORY = "owner/repo";
const ISSUES_PATH = `/repos/${REPOSITORY}/issues`;

const { NODE_ENV: _testRunnerNodeEnv, ...shellEnv } = process.env;

type Issue = { number: number; body: string; pull_request?: unknown };
type Write = { method: string; path: string; body: { body?: string } };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

const fakeGitHub = (issues: Issue[], options: { failComments?: boolean } = {}) => {
  const writes: Write[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === ISSUES_PATH) return Response.json(issues);
      if (options.failComments === true && pathname.endsWith("/comments")) {
        return new Response("unavailable", { status: 503 });
      }
      writes.push({ method: request.method, path: pathname, body: await request.json() });
      return Response.json({}, { status: 201 });
    },
  });
  stops.push(() => void server.stop(true));
  return { url: `http://localhost:${server.port}`, issues, writes };
};

const audit = (...entries: [string, string, string][]) =>
  JSON.stringify(
    Object.fromEntries(
      entries.map(([name, ghsa, severity]) => [
        name,
        [
          {
            url: `https://github.com/advisories/${ghsa}`,
            title: ghsa,
            severity,
            vulnerable_versions: "<1",
          },
        ],
      ]),
    ),
  );

const scheduledReportCommands = () =>
  workflowFileNames()
    .map((name) => workflowFile(name))
    .filter(
      (workflow) =>
        workflow.on?.schedule !== undefined &&
        [workflow, ...Object.values(workflow.jobs)].some(
          ({ permissions }) => permissions?.issues === "write",
        ),
    )
    .flatMap((workflow) => stepsOf(workflow))
    .flatMap((step) => /bun audit --json\s*\|\s*(.+)$/m.exec(step.run ?? "")?.[1]?.trim() ?? []);

const report = async (url: string, stdin: string) => {
  const commands = scheduledReportCommands();
  expect(commands).toHaveLength(1);
  const child = Bun.spawn(["bash", "-c", commands.join()], {
    cwd: REPO_ROOT,
    env: { ...shellEnv, GITHUB_API_URL: url, GITHUB_REPOSITORY: REPOSITORY, GITHUB_TOKEN: "t" },
    stdin: new Blob([stdin]),
    stdout: "pipe",
  });
  return { exitCode: await child.exited, stdout: await new Response(child.stdout).text() };
};

const commentsIn = (writes: Write[]) =>
  writes.filter(({ path }) => path.endsWith("/comments")).map(({ body }) => body.body);

const methodsAndPaths = (writes: Write[]) => writes.map(({ method, path }) => `${method} ${path}`);

const reportedOnce = async (stdin: string) => {
  const github = fakeGitHub([]);
  await report(github.url, stdin);
  github.issues.push({ number: 1, body: String(github.writes[0]?.body.body) });
  github.writes.length = 0;
  return github;
};

const MODERATE = "GHSA-aaaa-bbbb-cccc";
const LOW = "GHSA-dddd-eeee-ffff";
const ONE = audit(["a", LOW, "low"]);

describe("high 未満の advisory が、毎日走る workflow から issue に届く (ADR-0009 §H の毎日の report)", () => {
  test("open の issue が無い時、moderate と low の advisory だけの出力から issue を 1 つ作り、本文がすべての id を含む", async () => {
    const github = fakeGitHub([]);

    const { exitCode } = await report(
      github.url,
      audit(["a", MODERATE, "moderate"], ["b", LOW, "low"]),
    );

    expect(exitCode).toBe(0);
    expect(methodsAndPaths(github.writes)).toEqual([`POST ${ISSUES_PATH}`]);
    expect(github.writes[0]?.body.body).toContain(MODERATE);
    expect(github.writes[0]?.body.body).toContain(LOW);
  });

  test("前の日と同じ advisory の集合なら何も書かない。同じ通知を毎日くり返さず、issue の編集の履歴も増やさない", async () => {
    const github = await reportedOnce(ONE);

    const { exitCode } = await report(github.url, ONE);

    expect(exitCode).toBe(0);
    expect(github.writes).toEqual([]);
  });

  test("知っている advisory が別の package に出たら、増えた組だけを含む comment を 1 つ出す。同じ advisory でも、影響を受ける依存が増えている", async () => {
    const github = await reportedOnce(ONE);

    await report(github.url, audit(["a", LOW, "low"], ["b", LOW, "low"]));

    expect(commentsIn(github.writes)).toEqual<unknown>([expect.stringContaining(" b (low)")]);
    expect(commentsIn(github.writes).join()).not.toContain(" a (low)");
  });

  test("advisory が減っただけの日は comment しない。直したことは知らせる必要が無い", async () => {
    const github = await reportedOnce(audit(["a", LOW, "low"], ["b", MODERATE, "moderate"]));

    const { exitCode } = await report(github.url, ONE);

    expect(exitCode).toBe(0);
    expect(github.writes.map(({ method }) => method)).toEqual(["PATCH"]);
  });

  test("package 名や title の @ を mention にしない。@scope の package が実在の account に通知を送る", async () => {
    const github = fakeGitHub([]);

    await report(github.url, audit(["@opentelemetry/core", LOW, "low"]));

    const shown = String(github.writes[0]?.body.body).replace(/<!--[\s\S]*?-->/g, "");
    expect(shown).toContain("opentelemetry/core");
    expect(shown).not.toContain("@opentelemetry");
  });

  test("CI の audit が --ignore で通す advisory に印を付ける。CI の gate で止まらない理由が一覧から分かる", () => {
    const rows = parseAudit(audit(["a", LOW, "high"], ["b", MODERATE, "high"]));

    const body = renderBody(rows, ignoredBy(`bun audit --audit-level=high --ignore=${LOW}`));

    expect(body).toContain("| a | high (CI で ignore) |");
    expect(body).toContain("| b | high |");
  });

  test("新しい advisory の comment に失敗したら本文を更新しない。更新すると翌日は既知の id になり、知らせが二度と出ない", async () => {
    const github = fakeGitHub([{ number: 1, body: "<!-- advisories:  -->" }], {
      failComments: true,
    });

    const { exitCode } = await report(github.url, ONE);

    expect(exitCode).toBe(1);
    expect(github.writes).toEqual([]);
  });

  test("label の付いた open の issue が 2 件あると、どれを更新するか決められないので何も書かずに落ちる", async () => {
    const github = fakeGitHub([
      { number: 1, body: "" },
      { number: 2, body: "" },
    ]);

    const { exitCode, stdout } = await report(github.url, ONE);

    expect(exitCode).toBe(1);
    expect(stdout).toContain("::error::");
    expect(github.writes).toEqual([]);
  });

  test("issues の一覧に混ざる pull request は、label が付いていても更新の対象にしない", async () => {
    const github = fakeGitHub([{ number: 9, body: "", pull_request: {} }]);

    await report(github.url, ONE);

    expect(methodsAndPaths(github.writes)).toEqual([`POST ${ISSUES_PATH}`]);
  });

  test("JSON として読めない出力では 0 以外で終わり、GitHub に書き込まない", async () => {
    const github = fakeGitHub([]);

    const { exitCode } = await report(github.url, "error: could not reach the advisory database");

    expect(exitCode).not.toBe(0);
    expect(github.writes).toEqual([]);
  });
});

describe("bun audit の --ignore の置き場所と、CI の依存の audit (ADR-0009 §B)", () => {
  test("workflow は bun audit の --ignore を直に書かない。package.json の audit だけが持ち、CI の gate と毎日の report が同じ一覧を読む", () => {
    const writingIgnore = workflowFileNames().filter((name) => {
      const text = readRepoFile(`.github/workflows/${name}`);
      return /bun audit\b/.test(text) && /--ignore\b/.test(text);
    });

    expect(writingIgnore).toEqual([]);
  });

  test("表の依存の audit は high 以上で落ち、--ignore は 1 つも無い (付ける時は ADR-0009 に理由と外す条件を書く)", () => {
    const { scripts = {} } = readPackageJson();
    const audits = Object.values(CHECKS)
      .map(({ command }) => scripts[/^bun run (\S+)$/.exec(command)?.[1] ?? ""] ?? command)
      .filter((command) => /^\s*bun audit\b/.test(command));

    expect(audits).toHaveLength(1);
    expect(audits[0]).toContain("--audit-level=high");
    expect([...ignoredBy(audits[0] ?? "")]).toEqual([]);
  });
});
