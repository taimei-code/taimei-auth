import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { CHECKS, PREPARATIONS, type Step } from "../../scripts/checks";
import { REPO_ROOT, tempDirs, writeFiles } from "./config-invariant-helpers";
import { stepsOf, workflowFile } from "./workflow-file";

const CHECK_SCRIPT = "scripts/check-lockfile-release-age.ts";
const SEVEN_DAYS_IN_SECONDS = 7 * 86_400;
const DAY_MS = 86_400_000;
const SPAWN_TIMEOUT_MS = 60_000;

const { NODE_ENV: _testRunnerNodeEnv, ...shellEnv } = process.env;

const ci = workflowFile("ci.yml");
const table: Readonly<Record<string, Step>> = { ...PREPARATIONS, ...CHECKS };

const waitsForDependencies = ({ needs }: Step): boolean =>
  needs.some((need) => need === "dependencies" || waitsForDependencies(PREPARATIONS[need]));

describe("bun.lock の公開日時の検査は、CI の PR で、依存を入れる前に走る (ADR-0009 §H)", () => {
  test("依存を入れるのは用意 dependencies だけで、版の検査が通ってから始まる", () => {
    expect(
      Object.entries(table).flatMap(([name, { command }]) =>
        /\bbun install\b/.test(command) ? [name] : [],
      ),
    ).toEqual(["dependencies"]);
    expect(PREPARATIONS.dependencies.needs).toEqual(["releaseAge"]);
    expect(PREPARATIONS.releaseAge.command).toContain(CHECK_SCRIPT);
  });

  test("依存を待たずに始まる行は、依存の package の code を動かさない物だけ (行を足す時は、動かさないことを確かめてからここに書く)", () => {
    expect(
      Object.entries(table).flatMap(([name, step]) => (waitsForDependencies(step) ? [] : [name])),
    ).toEqual([
      "releaseAge",
      "dependencies",
      "nodeInMemory",
      "database",
      "domainProjects",
      "audit",
      "shellcheck",
    ]);
  });

  test("ci.yml は pull_request で走り、どの job も表の行のほかに何も流さず、checkout は比べる相手の commit まで取る", () => {
    expect(ci.on).toHaveProperty("pull_request");
    for (const { steps = [] } of Object.values(ci.jobs)) {
      const runs = steps.filter(({ run }) => run !== undefined);
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.filter(({ run = "" }) => !/^bun scripts\/check\.ts \w+$/.test(run))).toEqual([]);
      expect(steps.filter((step) => step.if ?? step["continue-on-error"])).toEqual([]);
      expect(
        steps
          .filter((step) => step.uses?.startsWith("actions/checkout@") === true)
          .map((step) => step.with),
      ).toEqual([{ "fetch-depth": 2, "persist-credentials": false }]);
    }
  });

  test("表の検査は、どれも ci.yml のどれかの step から流れる (表に足して ci.yml に書き忘れると、流れていないことに気付けない)", () => {
    const wanted = stepsOf(ci).flatMap(({ run = "" }) => run.split(" ")[2] ?? []);
    expect(
      Object.entries(CHECKS).filter(
        ([name, { job }]) => !wanted.includes(name) && !wanted.includes(job),
      ),
    ).toEqual([]);
  });
});

const PUBLISHED_DAYS_AGO: Readonly<Record<string, number>> = {
  "taimei-auth-old": 30,
  "taimei-auth-another-old": 30,
  "taimei-auth-young": 1,
  "@taimei-auth/old": 30,
  "@taimei-auth/young": 1,
};
const VERSION = "1.0.0";

const registryEntry = (name: string) => [`${name}@${VERSION}`, "", {}, `sha512-${name}`] as const;

const OLD = registryEntry("taimei-auth-old");
const ANOTHER_OLD = registryEntry("taimei-auth-another-old");
const YOUNG = registryEntry("taimei-auth-young");
const SCOPED_OLD = registryEntry("@taimei-auth/old");
const SCOPED_YOUNG = registryEntry("@taimei-auth/young");

const SCOPED_TARBALL = [
  "@sindresorhus/is@https://registry.npmjs.org/@sindresorhus/is/-/is-4.6.0.tgz",
  { hasInstallScript: true },
  "sha512-x",
];
const GITHUB_ID = "is-odd@github:i-voted-for-trump/is-odd#a80ee0d";
const GITHUB = [GITHUB_ID, {}, "i-voted-for-trump-is-odd-a80ee0d", "sha512-x"];
const GIT_SSH = ["taimei-auth-git@git+ssh://git@github.com/taimei-code/x.git#0123456", {}, "x"];

const serve = (fetch: (request: Request) => Response) =>
  Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });

const answering = serve((request) => {
  const name = decodeURIComponent(new URL(request.url).pathname.slice(1));
  const ageDays = PUBLISHED_DAYS_AGO[name];
  if (ageDays === undefined) return Response.json({ error: "Not found" }, { status: 404 });
  const publishedAt = new Date(Date.now() - ageDays * DAY_MS).toISOString();
  return Response.json({ name, time: { [VERSION]: publishedAt } });
});
const failing = serve(() => new Response("registry is down", { status: 503 }));
const closed = serve(() => new Response());
const REGISTRIES = {
  answering: `http://127.0.0.1:${answering.port}/`,
  failing: `http://127.0.0.1:${failing.port}/`,
  unreachable: `http://127.0.0.1:${closed.port}/`,
};
await closed.stop(true);

const newDir = tempDirs();
afterAll(async () => {
  await Promise.all([answering.stop(true), failing.stop(true)]);
});

const git = (cwd: string, args: readonly string[]) => {
  const settings = [
    "user.name=t",
    "user.email=t@example.invalid",
    "commit.gpgsign=false",
    "core.hooksPath=/dev/null",
  ].flatMap((setting) => ["-c", setting]);
  const ran = spawnSync("git", [...settings, ...args], { cwd, encoding: "utf8", env: shellEnv });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")} に失敗した\n${ran.stderr}`);
};

type LockEntries = readonly (readonly unknown[])[];

const lockfileWith = (entries: LockEntries) =>
  JSON.stringify({
    lockfileVersion: 1,
    configVersion: 1,
    workspaces: { "": { name: "taimei-auth-fixture" } },
    packages: Object.fromEntries(entries.map((entry, index) => [`pkg-${index}`, entry])),
  });

interface PullRequest {
  readonly added?: LockEntries;
  readonly base?: LockEntries;
  readonly registry?: keyof typeof REGISTRIES;
  readonly excludes?: readonly string[];
  readonly minimumReleaseAge?: string;
  readonly fromSubdirectory?: boolean;
}

const checkPullRequest = async ({
  added = [],
  base = [OLD],
  registry = "answering",
  excludes = [],
  minimumReleaseAge = String(SEVEN_DAYS_IN_SECONDS),
  fromSubdirectory = false,
}: PullRequest) => {
  const root = newDir("lockfile-release-age-", {
    "bunfig.toml": `[install]\nminimumReleaseAge = ${minimumReleaseAge}\nregistry = "${REGISTRIES[registry]}"\nminimumReleaseAgeExcludes = ${JSON.stringify(excludes)}\n`,
    "bun.lock": lockfileWith(base),
  });
  mkdirSync(join(root, "web"));
  symlinkSync(join(REPO_ROOT, "scripts"), join(root, "scripts"));
  git(root, ["init", "--quiet", "--initial-branch=main"]);
  git(root, ["add", "bun.lock", "bunfig.toml"]);
  git(root, ["commit", "--quiet", "-m", "base"]);
  git(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  writeFiles(root, { "bun.lock": lockfileWith([...base, ...added]) });
  git(root, ["commit", "--quiet", "--allow-empty", "-am", "head"]);

  const command = fromSubdirectory
    ? ["bun", join(REPO_ROOT, CHECK_SCRIPT), "origin/main"]
    : ["sh", "-c", PREPARATIONS.releaseAge.command];
  const child = Bun.spawn(command, {
    cwd: fromSubdirectory ? join(root, "web") : root,
    env: shellEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, output: `${stdout}${stderr}` };
};

const PASSES = 0;
const FAILS = 1;

const endsWith = (exitCode: number, shown: string): unknown => ({
  exitCode,
  output: expect.stringContaining(shown),
});

describe("表の版の検査は、bun.lock に入った公開から 7 日未満の版と、公開日時を確かめられない entry を止める", () => {
  test.each<[string, PullRequest, number, string]>([
    ["公開から 1 日の版を足した", { added: [YOUNG] }, FAILS, `taimei-auth-young@${VERSION}`],
    ["公開から 30 日の版だけを足した", { added: [ANOTHER_OLD] }, PASSES, "1 版"],
    ["bun.lock を base から変えない", {}, PASSES, "0 版"],
    [
      "公開から 1 日の版を minimumReleaseAgeExcludes に書いて足した",
      { added: [YOUNG], excludes: ["taimei-auth-young"] },
      PASSES,
      "0 版",
    ],
    [
      "版を足し、registry が 5xx を返す",
      { added: [ANOTHER_OLD], registry: "failing" },
      FAILS,
      "503",
    ],
    [
      "版を足し、registry に接続できない",
      { added: [ANOTHER_OLD], registry: "unreachable" },
      FAILS,
      "に届かない",
    ],
    [
      "minimumReleaseAgeExcludes に書いた scoped な package の tarball を足した",
      { added: [SCOPED_TARBALL], registry: "failing", excludes: ["@sindresorhus/is"] },
      PASSES,
      "0 版",
    ],
    [
      "minimumReleaseAgeExcludes に書いた GitHub の entry を足した",
      { added: [GITHUB], registry: "failing", excludes: ["is-odd"] },
      PASSES,
      "0 版",
    ],
    [
      "minimumReleaseAgeExcludes に書いた git+ssh://git@… の entry を足した",
      { added: [GIT_SSH], registry: "failing", excludes: ["taimei-auth-git"] },
      PASSES,
      "0 版",
    ],
    [
      "minimumReleaseAgeExcludes に書かない GitHub の entry を足した",
      { added: [GITHUB] },
      FAILS,
      GITHUB_ID,
    ],
    [
      "公開から 1 日の scoped な名前の版を足した",
      { base: [SCOPED_OLD], added: [SCOPED_YOUNG] },
      FAILS,
      `@taimei-auth/young@${VERSION}`,
    ],
    [
      "公開から 1 日の版を足し、repo の下の directory から走らせた",
      { added: [YOUNG], fromSubdirectory: true },
      FAILS,
      `taimei-auth-young@${VERSION}`,
    ],
    [
      "版が workspace: の entry を足し、registry に接続できない",
      {
        added: [["@taimei-code/auth-client@workspace:packages/auth-client"]],
        registry: "unreachable",
      },
      PASSES,
      "0 版",
    ],
    [
      "URL に @workspace: を含むだけの entry を足した",
      { added: [["x@https://h.example/@workspace:/x.tgz", {}, "sha512-x"]] },
      FAILS,
      "既定の registry の entry でない",
    ],
    [
      "名前と版に分けられない entry を足した",
      { added: [["x", "", {}, "sha512-x"]] },
      FAILS,
      "名前と版に分けられない",
    ],
  ])(
    "%s PR の検査の終了の status と出力",
    async (_, pullRequest, exitCode, shown) => {
      expect(await checkPullRequest(pullRequest)).toEqual<unknown>(endsWith(exitCode, shown));
    },
    SPAWN_TIMEOUT_MS,
  );

  test.each(["0", "-1", "nan", "inf", "-inf"])(
    "bunfig.toml の minimumReleaseAge が %s なら、bun が bunfig.toml を読まない下の directory から走らせても、理由を出して落ちる",
    async (minimumReleaseAge) => {
      expect(
        await checkPullRequest({ minimumReleaseAge, fromSubdirectory: true }),
      ).toEqual<unknown>(endsWith(FAILS, "minimumReleaseAge が正の有限の数でない"));
    },
    SPAWN_TIMEOUT_MS,
  );
});
