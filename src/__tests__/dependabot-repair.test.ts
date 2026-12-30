import { describe, expect, test } from "bun:test";
import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { CHECKS, PREPARATIONS } from "../../scripts/checks";
import { gateOf } from "../../scripts/dependabot-gate";
import { planOf } from "../../scripts/dependabot-plan";
import {
  type Change,
  changesOf,
  encodedChanges,
  isRepairable,
  isTestFile,
  OUTCOMES,
  KEPT_FILES,
  REPAIRABLE_FILES,
  type Repair,
  repairAnswerOf,
  repairOf,
} from "../../scripts/dependabot-repair";
import { changesBetween } from "../../scripts/dependabot-repair-changes";
import { LOOSENING_WORDS, repairRefusalOf } from "../../scripts/dependabot-repair-check";
import { commitRepair } from "../../scripts/dependabot-repair-commit";
import { logsOf } from "../../scripts/dependabot-repair-material";
import { notifyRepair, type Published } from "../../scripts/dependabot-repair-notify";
import { type NoticeKind, noticeMarkOf } from "../../scripts/dependabot-review";
import { githubGraphql } from "../../scripts/github";
import { tempDirs, workflowFileNames } from "./config-invariant-helpers";
import { commentsAt, commitSignedBy, encodedFile, fakeGitHub, type Responses } from "./fake-github";
import { readRepoFile, repoFiles } from "./source-scan";
import { stepsOf, workflowFile } from "./workflow-file";

const HEAD = "head-sha";
const DEPENDABOT = commitSignedBy("dependabot[bot]");
const REPAIR = commitSignedBy("taimei-auth-dependabot-merge[bot]");
const noticed = (kind: NoticeKind, login = "github-actions[bot]") => ({
  user: { login },
  body: noticeMarkOf({ head: HEAD, kind }),
});
const run = (name: string, conclusion: string | null, slug = "github-actions") => ({
  id: name.length,
  name,
  conclusion,
  app: { slug },
});

type Pull = Readonly<{
  user: string;
  labels: readonly string[];
  mergeable: boolean | null;
  commits: readonly object[];
  files: readonly string[];
  runs: readonly object[];
  comments: readonly object[];
}>;
const FAILED: Pull = {
  user: "dependabot[bot]",
  labels: ["dependencies"],
  mergeable: true,
  commits: [DEPENDABOT],
  files: ["package.json", "packages/auth-client/package.json", "bun.lock"],
  runs: [run("check", "failure"), run("test --shard=1/2", "success")],
  comments: [],
};

const responsesOf = (number: number, over: Partial<Pull> = {}): Responses => {
  const pull = { ...FAILED, ...over };
  const head = number === 7 ? HEAD : `head-${number}`;
  return {
    [`/pulls/${number}`]: {
      state: "open",
      title: "bump x",
      user: { login: pull.user },
      base: { ref: "main" },
      head: { sha: head, ref: `dependabot/bun/x-${number}` },
      labels: pull.labels.map((name) => ({ name })),
      mergeable: pull.mergeable,
    },
    [commentsAt(number)]: pull.comments,
    [`/commits/${head}/check-runs?per_page=100`]: {
      check_runs: pull.runs,
      total_count: pull.runs.length,
    },
    [`/compare/main...${head}?per_page=100`]: {
      commits: pull.commits,
      total_commits: pull.commits.length,
      files: pull.files.map((filename) => ({ filename, status: "modified" })),
    },
  };
};

const LISTED = "/issues?creator=dependabot%5Bbot%5D&state=open&per_page=100";
const planWith = async (responses: Responses, numbers = [7], isRepairing = true) =>
  planOf(
    fakeGitHub({
      [LISTED]: numbers.map((number) => ({ number })),
      "/branches/main": {
        protection: { required_status_checks: { contexts: ["check", "test --shard=1/2"] } },
      },
      ...responses,
    }).call,
    isRepairing,
  );
const chosen = async (over: Partial<Pull> = {}, isRepairing = true) => {
  const { pulls, repairs } = await planWith(responsesOf(7, over), [7], isRepairing);
  return { pulls: pulls.map(({ gate }) => gate), repairs: repairs.map(({ number }) => number) };
};

type Chosen = Awaited<ReturnType<typeof chosen>>;
const REPAIRED: Chosen = { pulls: [], repairs: [7] };
const TOLD: Chosen = { pulls: ["unjudged"], repairs: [] };
const NOTHING: Chosen = { pulls: [], repairs: [] };

describe("直す PR の選び方", () => {
  test("必須 check が落ちた Dependabot の PR は、判定に渡さず、落ちた job と branch を付けて修復に渡す", async () => {
    const { pulls, repairs } = await planWith(responsesOf(7));
    expect(pulls).toEqual([]);
    expect(repairs).toMatchObject([
      {
        number: 7,
        head: HEAD,
        branch: "dependabot/bun/x-7",
        title: "bump x",
        jobs: [{ id: 5, name: "check" }],
      },
    ]);
    expect(repairOf(JSON.stringify(repairs[0]))).toEqual<unknown>(repairs[0]);
  });

  test.each<[string, Partial<Pull>]>([
    ["判定なしと知らせた後", { comments: [noticed("unjudged")] }],
    ["修復の commit が 1 つある", { commits: [DEPENDABOT, REPAIR], files: ["src/a.ts"] }],
    ["直した印を、ほかの人が書いた", { comments: [noticed("unrepaired", "someone")] }],
  ])("%s PR も直す", async (_, over) => {
    expect(await chosen(over)).toEqual(REPAIRED);
  });

  test("変数が on でなければ、直さずに判定なしで知らせる", async () => {
    expect(await chosen({}, false)).toEqual(TOLD);
  });

  test.each<[string, Partial<Pull>, string]>([
    [
      "落ちた check が GitHub Actions の物でない",
      { runs: [run("check", "failure", "other"), run("test --shard=1/2", "success")] },
      "GitHub Actions",
    ],
    ["必須 check の 1 つが無い", { runs: [run("check", "failure")] }, "test --shard=1/2 が無い"],
    ["PR の作成者が Dependabot でない", { user: "someone" }, "作成者"],
    ["人の commit がある", { commits: [DEPENDABOT, commitSignedBy("someone")] }, "ほかの commit"],
    [
      "App の名前の commit に署名が無い",
      { commits: [DEPENDABOT, { ...REPAIR, commit: { verification: { verified: false } } }] },
      "ほかの commit",
    ],
    [
      "GitHub Actions の更新である",
      { files: [".github/workflows/ci.yml"] },
      ".github/workflows/ci.yml",
    ],
    ["直してよい path の外が変わる", { files: ["scripts/check.ts"] }, "scripts/check.ts"],
    ["修復の commit が 2 つある", { commits: [DEPENDABOT, REPAIR, REPAIR] }, "2 回した"],
    ["main と衝突している", { mergeable: false }, "衝突"],
    [
      "修復が誤りだったという label がある",
      { labels: ["dependabot-repair-wrong"] },
      "dependabot-repair-wrong",
    ],
  ])("%s PR は直さず、理由を付けて判定なしで知らせる", async (_, over, reason) => {
    expect(await chosen(over)).toEqual(TOLD);
    const { pulls } = await planWith(responsesOf(7, over));
    expect(pulls[0]?.notes[0]).toStartWith("自動の修復をしない: ");
    expect(pulls[0]?.notes[0]).toContain(reason);
  });

  test.each<[string, Partial<Pull>]>([
    [
      "必須 check の 1 つが終わっていない",
      { runs: [run("check", "failure"), run("test --shard=1/2", null)] },
    ],
    ["GitHub が衝突をまだ調べていない", { mergeable: null }],
    ["同じ head を直した後", { comments: [noticed("repaired")] }],
    ["同じ head を直せないと知らせた後", { comments: [noticed("unrepaired")] }],
  ])("%s PR には、この回は何もしない", async (_, over) => {
    expect(await chosen(over)).toEqual(NOTHING);
  });

  test("変数を消した後も、直せないと知らせた PR に、判定なしを重ねて知らせない", async () => {
    expect(await chosen({ comments: [noticed("unrepaired")] }, false)).toEqual(NOTHING);
  });

  test("commit か file の一部しか読めない PR は直さない", async () => {
    const at = `/compare/main...${HEAD}?per_page=100`;
    const { repairs } = await planWith({
      ...responsesOf(7),
      [at]: { commits: [DEPENDABOT], total_commits: 101, files: [] },
    });
    expect(repairs).toEqual([]);
    expect(await chosen({ files: Array.from({ length: 300 }, () => "src/a.ts") })).toEqual(TOLD);
  });

  test("1 回に直すのは番号の小さい 2 件までで、残りには何も書かない", async () => {
    const numbers = [12, 11, 10];
    const responses = numbers
      .map((number) => responsesOf(number))
      .reduce<Responses>((all, each) => ({ ...all, ...each }), {});
    const { pulls, repairs } = await planWith(responses, numbers);
    expect(repairs.map(({ number }) => number)).toEqual([10, 11]);
    expect(pulls).toEqual([]);
  });

  test("直した PR は、許可リストの道具だけを上げて必須 check が通っても、自動の merge の候補にならない", async () => {
    const lockWith = (version: string) =>
      encodedFile({
        lockfileVersion: 1,
        workspaces: { "": { name: "app", devDependencies: { oxlint: "^1.0.0" } } },
        packages: { oxlint: [`oxlint@${version}`, "", {}, `sha512-${version}`] },
      });
    const gateWith = (commits: readonly object[]) =>
      gateOf(
        fakeGitHub({
          ...responsesOf(7, { runs: [run("check", "success")] }),
          "/branches/main": { protection: { required_status_checks: { contexts: ["check"] } } },
          [`/compare/main...${HEAD}?per_page=100`]: {
            base_commit: { sha: "main" },
            merge_base_commit: { sha: "base" },
            commits,
            total_commits: commits.length,
            files: [{ filename: "bun.lock", status: "modified" }],
          },
          "/contents/bun.lock?ref=main": lockWith("1.1.0"),
          "/contents/bun.lock?ref=base": lockWith("1.1.0"),
          [`/contents/bun.lock?ref=${HEAD}`]: lockWith("1.2.0"),
        }).call,
        "7",
      );
    expect(await gateWith([DEPENDABOT])).toEqual({ kind: "candidate", head: HEAD });
    expect(await gateWith([DEPENDABOT, REPAIR])).toMatchObject({
      kind: "human",
      reasons: [{ rule: "author" }],
    });
  });
});

describe("直してよい path", () => {
  test.each([
    "src/worker.ts",
    "src/__tests__/wide-inputs.test.ts",
    "testing/bun-server.ts",
    "infra/new.ts",
    "packages/auth-client/checks/write-api-copies.ts",
    "playwright.config.ts",
  ])("%s は直せる", (path) => {
    expect(isRepairable(path)).toBe(true);
  });

  test.each([
    ".github/workflows/ci.yml",
    "scripts/check.ts",
    "lint/rules/repo.mts",
    "bun.lock",
    "package.json",
    "packages/auth-client/package.json",
    "drizzle/0001.sql",
    "patches/x.patch",
    "src/tsconfig.json",
    "web/domain-projects/base.json",
    "src/CLAUDE.md",
    "packages/auth-client/api/exports.txt",
    "src/__tests__/dependabot-repair.test.ts",
    "src/__tests__/workflow-file.ts",
    "src/../.github/workflows/ci.yml",
    "../src/a.ts",
    "/src/a.ts",
    "./src/a.ts",
    "src/.gitignore",
    "src/.claude/hooks/a.ts",
    "src/biome.json",
    "testing/postgres.sh",
    "testing/__tests__/preload.ts",
    "src//a.ts",
  ])("%s は直せない", (path) => {
    expect(isRepairable(path)).toBe(false);
  });

  test("表のどの行も、今の repo の file に当たる", () => {
    const files = repoFiles();
    const unused = [...REPAIRABLE_FILES, ...KEPT_FILES].filter(
      (pattern) => !files.some((file) => new Bun.Glob(pattern).match(file)),
    );
    expect(unused).toEqual([]);
  });

  test("検査とその準備が起動する file と、試験の前に読む file は、どれも直せない (検査を通す側が検査を書き換えられる)", () => {
    const commands = [...Object.values(CHECKS), ...Object.values(PREPARATIONS)];
    const launched = commands.flatMap(({ command }) => [
      ...command.matchAll(/\b(?:bun|bash) ([\w./-]+\.(?:ts|sh))/g),
    ]);
    const preloaded = [...readRepoFile("bunfig.toml").matchAll(/"\.\/(.+\.ts)"/g)];
    const paths = [...launched, ...preloaded].map(([, path = ""]) => path);
    for (const known of [
      "testing/run-tests.ts",
      "testing/postgres.sh",
      "testing/__tests__/preload.ts",
    ])
      expect(paths).toContain(known);
    expect(paths.filter(isRepairable)).toEqual([]);
  });
});

test("この仕組みの試験が import する補助の file は、どれも直せない (権限を確かめる試験の土台を、直す側が書き換えられる)", async () => {
  const tests = repoFiles("src/__tests__").filter((path) =>
    /\/dependabot-[\w-]+\.test\.ts$/.test(path),
  );
  const imports = await Promise.all(
    tests.map(async (path) =>
      new Bun.Transpiler({ loader: "ts" }).scanImports(await Bun.file(path).text()),
    ),
  );
  const helpers = imports.flat().flatMap(({ path }) => /^\.\/(.+)$/.exec(path)?.[1] ?? []);
  expect(helpers).toContain("fake-github");
  expect(helpers.map((name) => `src/__tests__/${name}.ts`).filter(isRepairable)).toEqual([]);
});

const newDir = tempDirs();
const treeOf = async (files: Readonly<Record<string, string>>) => {
  const root = newDir("dependabot-repair-", files);
  await symlink("CLAUDE.md", join(root, "AGENTS.md"));
  return root;
};

describe("元の tree と直した tree の比較", () => {
  test("足した file、変えた file、消した file だけを読み、JSON にして戻しても同じになる", async () => {
    const original = await treeOf({ "src/same.ts": "1", "src/old.ts": "1", "src/edit.ts": "あ" });
    const edited = await treeOf({ "src/same.ts": "1", "src/new.ts": "2", "src/edit.ts": "い" });
    const changes = await changesBetween(original, edited);
    const shown = (all: readonly Change[]) =>
      all.map(({ path, status, content }) => [path, status, content.toString()]);
    expect(shown(changes)).toEqual([
      ["src/edit.ts", "modified", "い"],
      ["src/new.ts", "added", "2"],
      ["src/old.ts", "deleted", ""],
    ]);
    expect(shown(changesOf(encodedChanges(changes)))).toEqual(shown(changes));
  });

  test("symlink が増えるか、file が symlink に変わるか、symlink の先が変われば落ちる", async () => {
    const original = await treeOf({ "src/a.ts": "1" });
    const added = await treeOf({ "src/a.ts": "1" });
    await symlink("/etc/passwd", join(added, "src/b.ts"));
    const replaced = await treeOf({});
    await mkdir(join(replaced, "src"));
    await symlink("/etc/passwd", join(replaced, "src/a.ts"));
    const moved = await treeOf({ "src/a.ts": "1" });
    await rm(join(moved, "AGENTS.md"));
    await symlink("/etc/passwd", join(moved, "AGENTS.md"));
    for (const edited of [added, replaced, moved]) {
      await expect(changesBetween(original, edited)).rejects.toThrow("symlink");
    }
  });

  test("普通の file でない物があれば落ちる", async () => {
    const edited = await treeOf({});
    const server = Bun.listen({ unix: join(edited, "s"), socket: { data: () => undefined } });
    try {
      await expect(changesBetween(await treeOf({}), edited)).rejects.toThrow("普通の file でない");
    } finally {
      server.stop();
    }
  });

  test("Claude の token の形の文字列があれば、artifact を作る前に落ちる (artifact は誰でも取れる)", async () => {
    const edited = await treeOf({ "src/a.ts": 'const t = "sk-ant-oat01-x";' });
    await expect(changesBetween(await treeOf({}), edited)).rejects.toThrow("token");
  });
});

const changeOf = (path: string, text = "x", status: Change["status"] = "modified"): Change => ({
  path,
  status,
  content: Buffer.from(text),
});
const originalOf = (path: string, text: string): Responses => ({
  [`/contents/${path}?ref=${HEAD}`]: {
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  },
});
const refusalWith = (
  changes: readonly Change[],
  responses: Responses = originalOf("src/a.ts", ""),
) => repairRefusalOf(fakeGitHub(responses).call, HEAD, changes);

describe("修正を捨てる条件", () => {
  test("直してよい path の、小さい文字の変更は捨てない。試験でない file は消せる", async () => {
    const changes = [
      changeOf("src/a.ts", "const a = 1;"),
      changeOf("src/new.ts", "const b = 1;", "added"),
      changeOf("src/old.ts", "", "deleted"),
    ];
    expect(await refusalWith(changes)).toBe("");
  });

  test.each<[string, readonly Change[], string]>([
    ["変わった file が無い", [], "変わった file が無い"],
    [
      "直してよい path の外が 1 つでもある",
      [changeOf("src/a.ts"), changeOf("bun.lock")],
      "bun.lock",
    ],
    ["path が外へ出る", [changeOf("src/../.github/workflows/ci.yml")], "path の外"],
    [
      "file が 30 を超える",
      Array.from({ length: 31 }, (_, at) => changeOf(`src/${at}.ts`, "x", "added")),
      "大きすぎる",
    ],
    ["中身が 500 KB を超える", [changeOf("src/a.ts", "x".repeat(500_001))], "大きすぎる"],
    ["NUL を含む", [changeOf("src/a.ts", "a\0b")], "文字でない"],
    [
      "UTF-8 でない",
      [{ ...changeOf("src/a.ts"), content: Buffer.from([0xff, 0xfe]) }],
      "文字でない",
    ],
    [
      "試験を消す",
      [changeOf("src/x/__tests__/a.test.ts", "", "deleted")],
      "試験の file を消している",
    ],
    ["e2e を消す", [changeOf("e2e/a.e2e.ts", "", "deleted")], "試験の file を消している"],
    ["token の形がある", [changeOf("src/a.ts", "sk-ant-x")], "token"],
  ])("%s修正は捨てる", async (_, changes, shown) => {
    expect(await refusalWith(changes)).toContain(shown);
  });

  test.each(LOOSENING_WORDS.map((word) => [word]))(
    "検査を外す語 %s が増える修正は捨て、もとからある語と、減らす修正は捨てない",
    async (word) => {
      const once = originalOf("src/a.ts", `a ${word}`);
      expect(await refusalWith([changeOf("src/a.ts", `b ${word} ${word}`)], once)).toContain(word);
      expect(await refusalWith([changeOf("src/n.ts", word, "added")])).toContain(word);
      expect(await refusalWith([changeOf("src/a.ts", `b ${word}`)], once)).toBe("");
      expect(await refusalWith([changeOf("src/a.ts", "b")], once)).toBe("");
    },
  );

  test("試験の数が減る修正は捨て、中身だけを変える修正は捨てない", async () => {
    const path = "src/x/__tests__/a.test.ts";
    const before = originalOf(path, 'test("a", f);\ntest.each([1])("b", f);\nit("c", f);');
    expect(await refusalWith([changeOf(path, "")], before)).toContain("試験の数が減っている");
    expect(await refusalWith([changeOf(path, 'test("a", f);\nit("c", f);')], before)).toContain(
      "試験の数が減っている",
    );
    const edited = 'test("a", g);\ntest.each([2])("b", g);\nit("c", g);';
    expect(await refusalWith([changeOf(path, edited)], before)).toBe("");
  });

  test("検査を外す語は、別の語の一部なら数えない", async () => {
    expect(await refusalWith([changeOf("src/a.ts", "process.exit(1); has anything")])).toBe("");
  });

  test("元の file を読めなければ落ちる (比べずに通さない)", async () => {
    await expect(refusalWith([changeOf("src/a.ts")], {})).rejects.toThrow("404");
  });
});

const TARGET: Repair = {
  number: 7,
  head: HEAD,
  notes: [],
  branch: "dependabot/bun/x",
  title: "build(deps-dev): bump x from 1 to 2",
  jobs: [{ id: 1, name: "check" }],
};

describe("修復の commit", () => {
  const committed = async (changes: readonly Change[]) => {
    const sent: object[] = [];
    const oid = await commitRepair(
      fakeGitHub(originalOf("src/a.ts", "")).call,
      (_, variables) => {
        sent.push(variables);
        return Promise.resolve({ createCommitOnBranch: { commit: { oid: "new-sha" } } });
      },
      "owner/repo",
      TARGET,
      changes,
    ).catch(String);
    return { oid, sent };
  };

  test("直した時の head を指定し、直した file だけを送る", async () => {
    const changes = [changeOf("src/a.ts", "あ"), changeOf("src/b.ts", "", "deleted")];
    expect(await committed(changes)).toEqual({
      oid: "new-sha",
      sent: [
        {
          input: {
            branch: { repositoryNameWithOwner: "owner/repo", branchName: "dependabot/bun/x" },
            expectedHeadOid: HEAD,
            message: { headline: "fix(deps): bump x from 1 to 2 に code を合わせる" },
            fileChanges: {
              additions: [{ path: "src/a.ts", contents: Buffer.from("あ").toString("base64") }],
              deletions: [{ path: "src/b.ts" }],
            },
          },
        },
      ],
    });
  });

  test("捨てる条件に当たる変更は、前の step を通っていても送らない", async () => {
    const { oid, sent } = await committed([changeOf(".github/workflows/ci.yml")]);
    expect(sent).toEqual([]);
    expect(oid).toContain("path の外");
  });

  test("GraphQL が 200 で errors を返せば落ちる (head が動いた時も 200 で返る)", async () => {
    const answers = [{ data: { ok: 1 } }, { data: null, errors: [{ type: "STALE_DATA" }] }];
    const server = Bun.serve({ port: 0, fetch: () => Response.json(answers.shift()) });
    const before = { ...process.env };
    Object.assign(process.env, { GITHUB_GRAPHQL_URL: server.url.href, GITHUB_TOKEN: "x" });
    try {
      expect(await githubGraphql("query", {})).toEqual({ ok: 1 });
      await expect(githubGraphql("query", {})).rejects.toThrow("STALE_DATA");
    } finally {
      for (const name of ["GITHUB_GRAPHQL_URL", "GITHUB_TOKEN"]) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
      await server.stop(true);
    }
  });
});

describe("修復の答えと資料", () => {
  test.each([
    ["空", ""],
    ["壊れた JSON", "{"],
    ["知らない値", '{"outcome":"fixed","reasons":["x"]}'],
    ["理由が無い", '{"outcome":"repaired","reasons":[]}'],
    ["理由に token の形がある", '{"outcome":"repaired","reasons":["sk-ant-oat01-x"]}'],
  ])("%sなら、直せなかったとして扱い、token を残さない", (_, output) => {
    const answer = repairAnswerOf(output);
    expect(answer.outcome).toBe("gave_up");
    expect(answer.reasons.join("")).not.toContain("sk-ant-");
    expect(answer.reasons).not.toEqual([]);
  });

  test("log は check の名前の file に置き、端末の制御文字を消す", async () => {
    const jobs = [{ id: 3, name: "test --shard=1/2" }];
    const logs = await logsOf((id) => Promise.resolve(`\u001b[31m✗\u001b[0m ${id}\r\n\tb\0`), jobs);
    expect([...logs]).toEqual([["logs/test --shard=1+2.txt", "✗ 3\n\tb"]]);
  });
});

describe("修復の知らせ", () => {
  const written = async (
    outcome: "repaired" | "gave_up",
    published: Published,
    over: Responses = {},
  ) => {
    const { call, writes } = fakeGitHub({
      ...responsesOf(7),
      "POST /issues/7/assignees": { assignees: [{ login: "owner" }] },
      ...over,
    });
    await notifyRepair(call, TARGET, { outcome, reasons: ["@all `理由`"] }, published, {
      assignee: "owner",
      runUrl: "https://example.com/run",
    });
    return writes;
  };
  const FAILURE = { commit: undefined, refusal: "" };

  test("直した時は、直す前の head に印を付け、理由、変えた file、試験を変えたかを書き、人には割り当てない", async () => {
    const paths = ["src/a.ts", "src/__tests__/a.test.ts"];
    expect(await written("repaired", { commit: "new-sha", paths })).toEqual([
      ["POST /issues/7/labels", { labels: ["dependabot-repaired"] }],
      [
        "POST /issues/7/comments",
        {
          body: [
            `<!-- dependabot-review: ${HEAD} repaired -->`,
            `**自動の修復: commit new-sha を足した** (直す前の commit ${HEAD})`,
            "",
            "- `@all '理由'`",
            "",
            "変えた file:",
            "",
            "- `src/a.ts`",
            "- `src/__tests__/a.test.ts`",
            "",
            "**試験の file も変えた。** 試験を緩めていないかを先に見る。",
            "",
            "CI が通れば、次の回に判定する。自動では merge しない。修正が誤りなら、label `dependabot-repair-wrong` を付ける。[今回の run](https://example.com/run)",
          ].join("\n"),
        },
      ],
    ]);
  });

  test("試験を変えていなければ、そう書く", async () => {
    const writes = await written("repaired", { commit: "new-sha", paths: ["src/a.ts"] });
    expect(JSON.stringify(writes)).toContain("試験の file は変えていない。");
  });

  test.each<[string, "repaired" | "gave_up", string, string]>([
    ["直せない時", "gave_up", "", "code は変えていない。"],
    ["修正を捨てた時", "repaired", "`x` の理由", "- `直した code を捨てた: 'x' の理由`"],
    ["commit に失敗した時", "repaired", "", "commit できなかった"],
  ])("%sは、理由と次の手を書いて人に割り当てる", async (_, outcome, refusal, shown) => {
    const writes = await written(outcome, { commit: undefined, refusal });
    expect(writes.slice(0, 2)).toEqual([
      ["POST /issues/7/assignees", { assignees: ["owner"] }],
      ["POST /issues/7/labels", { labels: ["dependabot-needs-human"] }],
    ]);
    const body = JSON.stringify(writes[2]);
    expect(body).toContain(`<!-- dependabot-review: ${HEAD} unrepaired -->`);
    expect(body).toContain("- `@all '理由'`");
    expect(body).toContain(shown);
  });

  test.each<[string, Responses]>([
    ["head が動いた後", { "/pulls/7": { state: "open", head: { sha: "newer" } } }],
    ["PR が閉じた後", { "/pulls/7": { state: "closed", head: { sha: HEAD } } }],
    ["同じ head に知らせた後", { [commentsAt(7)]: [noticed("unrepaired")] }],
  ])("%sは、直せなかったことを書かない", async (_, over) => {
    expect(await written("gave_up", FAILURE, over)).toEqual([]);
  });

  test("試験の file は、名前か置き場で見分ける", () => {
    const tests = ["src/a/__tests__/helpers.ts", "web/a.test.tsx", "e2e/setup.ts"];
    expect(tests.filter((path) => !isTestFile(path))).toEqual([]);
    expect(isTestFile("src/contest.ts")).toBe(false);
  });
});

describe("修復する workflow の権限", () => {
  const entry = workflowFile("dependabot-review.yml");
  const workflow = workflowFile("dependabot-repair-pull.yml");
  const steps = stepsOf(workflow, "repair");
  const publish = stepsOf(workflow, "publish");
  const claude = steps.find(({ id }) => id === "claude")?.with ?? {};
  const claudeArgs = String(claude.claude_args);
  const runs = [...steps, ...publish].flatMap((step) => step.run ?? []);

  test("入口は、変数が on の時だけ修復を呼び、選ぶ script に変数を渡す", () => {
    expect(entry.jobs.repair?.if).toBe(
      "vars.DEPENDABOT_REPAIR == 'on' && needs.gate.outputs.repairs != '[]'",
    );
    expect(stepsOf(entry, "gate").find(({ id }) => id === "plan")?.env).toMatchObject({
      DEPENDABOT_REPAIR: `\${{ vars.DEPENDABOT_REPAIR }}`,
    });
  });

  test("Claude は、PR の tree の file を編集する道具だけを持つ", () => {
    expect(claudeArgs).toContain('--tools "Read,Grep,Glob,Edit,Write"\n');
    expect(claudeArgs).toContain('--disallowedTools "mcp__*"\n');
    expect(claudeArgs).toContain("--permission-mode dontAsk\n");
    expect(claudeArgs).toContain("--setting-sources user\n");
    expect(claudeArgs).toContain("--strict-mcp-config\n");
    expect(claudeArgs).toContain(`--add-dir \${{ runner.temp }}/repair\n`);
    expect(claudeArgs).not.toContain("--allowedTools");
    expect(JSON.parse(String(claude.settings))).toEqual({
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: true,
        allow: [`Edit(/\${{ runner.temp }}/repair/tree/**)`],
        deny: ["Read(./.git/**)"],
      },
    });
  });

  test("Claude に返させる値は script が読む値と同じで、指示は直してよい path をどれも伝える", () => {
    const [, schema = "{}"] = /--json-schema '(.*)'/.exec(claudeArgs) ?? [];
    expect(JSON.parse(schema)).toMatchObject({
      properties: { outcome: { enum: [...OUTCOMES] } },
    });
    const told = REPAIRABLE_FILES.map((pattern) => `\`${pattern.replace(/\*\*$/, "")}\``);
    expect(told.filter((path) => !String(claude.prompt).includes(path))).toEqual([]);
  });

  test("PR の head を取り出すのは Claude の job だけで、.git を消して workspace の外へ移してから使う", () => {
    const checkouts = (job: string) =>
      stepsOf(workflow, job)
        .filter(({ uses }) => uses?.startsWith("actions/checkout@"))
        .map((step) => step.with);
    expect(checkouts("repair")).toEqual([
      { "persist-credentials": false },
      {
        "persist-credentials": false,
        ref: `\${{ fromJSON(inputs.repair).head }}`,
        path: "pull-request",
      },
    ]);
    expect(checkouts("publish")).toEqual([{ "persist-credentials": false }]);
    expect(steps.find(({ run }) => run?.includes("pull-request"))?.run).toContain(
      'rm -rf pull-request/.git\ncp -a pull-request "$RUNNER_TEMP/repair-original"\nmv pull-request "$RUNNER_TEMP/repair/tree"',
    );
  });

  test("PR の tree の中で command を動かさず、依存も install しない", () => {
    expect([...steps, ...publish].filter((step) => step["working-directory"])).toEqual([]);
    expect(runs.join("\n")).not.toMatch(
      /\bbun (?:install|run|x)\b|\bcd "?\S*(?:tree|pull-request)/,
    );
    const launched = runs.flatMap((text) => [...text.matchAll(/^\s*bun (\S+)/gm)]);
    expect(launched.map(([, path]) => path)).toEqual([
      "scripts/dependabot-repair-material.ts",
      "scripts/dependabot-repair-changes.ts",
      "scripts/dependabot-repair-check.ts",
      "scripts/dependabot-repair-commit.ts",
      "scripts/dependabot-repair-notify.ts",
    ]);
  });

  test("publish は、修復が落ちても走り、捨てる条件に当たらない時だけ App の token を作って commit する", () => {
    const accepted = "steps.check.outputs.accepted == 'true'";
    expect(workflow.jobs.publish).toMatchObject({
      needs: "repair",
      if: `\${{ !cancelled() }}`,
      permissions: { contents: "read", "pull-requests": "write" },
    });
    expect(publish.slice(-4)).toMatchObject([
      { id: "check", env: { GITHUB_TOKEN: `\${{ github.token }}` } },
      { id: "app", if: accepted, with: { "permission-contents": "write" } },
      { id: "commit", if: accepted, env: { GITHUB_TOKEN: `\${{ steps.app.outputs.token }}` } },
      { if: `\${{ !cancelled() }}`, env: { GITHUB_TOKEN: `\${{ github.token }}` } },
    ]);
    expect(
      Object.keys(publish.at(-3)?.with ?? {}).filter((key) => key.startsWith("permission-")),
    ).toEqual(["permission-contents"]);
  });

  test("PR の commit で動く workflow は、secret を読まず、書き込みの権限を持たない (直した code が CI で動いても届く物が無い)", () => {
    const files = workflowFileNames().map((name) => ({ name, file: workflowFile(name) }));
    const onlyMain = { branches: ["main"] };
    const startedByPull = files.filter(({ file: { on = {} } }) =>
      Object.entries(on).some(
        ([event, filter]) =>
          !["schedule", "workflow_dispatch", "workflow_call"].includes(event) &&
          !Bun.deepMatch(onlyMain, filter ?? {}),
      ),
    );
    expect(startedByPull.map(({ name }) => name)).toEqual(["ci.yml"]);
    for (const { file } of startedByPull) {
      expect(Object.keys(file.on ?? {}).toSorted()).toEqual(["pull_request", "push"]);
      expect(JSON.stringify(file)).not.toMatch(/secrets[.[]/);
      expect(file.permissions).toEqual({ contents: "read" });
      expect(Object.values(file.jobs).filter((job) => job.permissions || job.secrets)).toEqual([]);
    }
  });
});
