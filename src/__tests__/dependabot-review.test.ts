import { describe, expect, test } from "bun:test";
import { lockfileOf } from "../../scripts/bun-lock";
import {
  isExpectedBinary,
  changedPackagesOf,
  materialOf,
  movedActionsIn,
  pathInside,
} from "../../scripts/dependabot-material";
import { refusalOf } from "../../scripts/dependabot-merge";
import { commentOf, notify } from "../../scripts/dependabot-notify";
import { planOf } from "../../scripts/dependabot-plan";
import {
  judgementOf,
  noticeMarkOf,
  type Planned,
  plannedOf,
  undecided,
  VERDICTS,
} from "../../scripts/dependabot-review";
import { workflowFileNames } from "./config-invariant-helpers";
import { commentsAt, commitSignedBy, encodedFile, fakeGitHub, type Responses } from "./fake-github";
import { stepsOf, workflowFile } from "./workflow-file";

const HEAD = "head-sha";
const SKIPPED = { result: "skipped", refusal: "" };
const RUN = { coverage: "差分は 10 byte", merge: SKIPPED, runUrl: "https://example.com/run" };
const PLANNED: Planned = {
  number: 7,
  head: HEAD,
  gate: "outside",
  notes: ["pg は許可リストに無い"],
};
const APPROVED = { verdict: "APPROVE", reasons: ["壊れる変更が無い"] } as const;
const NOTICE = {
  user: { login: "github-actions[bot]" },
  body: `${noticeMarkOf({ head: HEAD, kind: "judged" })}\n判定`,
};

describe("判定の答えの読み方", () => {
  test.each(VERDICTS.map((verdict) => [verdict]))("%s を、理由と一緒に読む", (verdict) => {
    expect(judgementOf(JSON.stringify({ verdict, reasons: ["理由"] }))).toEqual({
      verdict,
      reasons: ["理由"],
    });
  });

  test.each([
    ["空", ""],
    ["壊れた JSON", '{"verdict":"APPROVE"'],
    ["知らない値", '{"verdict":"approve","reasons":["x"]}'],
    ["verdict が配列", '{"verdict":["APPROVE"],"reasons":["x"]}'],
    ["理由が無い", '{"verdict":"APPROVE"}'],
    ["理由が 0 件", '{"verdict":"APPROVE","reasons":[]}'],
    ["理由が空白だけ", '{"verdict":"APPROVE","reasons":[" "]}'],
    ["理由が文字列でない", '{"verdict":"APPROVE","reasons":[1]}'],
    ["null", "null"],
  ])("%s なら、判定なしとして人へ回す", (_, output) => {
    expect(judgementOf(output).verdict).toBeUndefined();
  });

  test("判定の job が落ちた時は、考えられる原因を書く", () => {
    expect(judgementOf("").reasons).toEqual([
      "判定の job が答えを返さなかった (error、時間切れ、認証の期限切れ、利用枠の上限のどれか)",
    ]);
  });
});

describe("PR に書く comment", () => {
  test("判定と関門の文は 1 行の inline code に入れ、mention・link・見出しにしない", () => {
    const body = commentOf(
      "judged",
      { ...PLANNED, notes: ["@team `x`\n# 見出し"] },
      { verdict: "APPROVE", reasons: ["[link](https://x.test) @all\n\n`y`"] },
      RUN,
    );
    expect(body.split("\n")).toContain("- `[link](https://x.test) @all 'y'`");
    expect(body.split("\n")).toContain("- `@team 'x' # 見出し`");
  });
});

const openPull = (over: object = {}) => ({
  state: "open",
  head: { sha: HEAD },
  labels: [{ name: "dependencies" }, { name: "dependabot-needs-human" }],
  ...over,
});

const notified = async (
  over: Responses = {},
  judgement: Parameters<typeof notify>[2] = APPROVED,
  merge = SKIPPED,
) => {
  const { call, writes } = fakeGitHub({
    "/pulls/7": openPull(),
    [commentsAt(7)]: [],
    "POST /issues/7/assignees": { assignees: [{ login: "owner" }] },
    ...over,
  });
  await notify(call, PLANNED, judgement, "owner", { ...RUN, merge });
  return writes;
};

describe("PR への知らせ", () => {
  test("assignee、label、comment の順に書く (comment が知らせた印なので、途中で落ちた時は次の回にやり直す)", async () => {
    expect((await notified()).map(([call]) => call)).toEqual([
      "POST /issues/7/assignees",
      "POST /issues/7/labels",
      "POST /issues/7/comments",
    ]);
  });

  test("判定なしは、人が見る label を付ける", async () => {
    const writes = new Map(await notified({}, judgementOf("")));
    expect(writes.get("POST /issues/7/labels")).toEqual({ labels: ["dependabot-needs-human"] });
  });

  test("必須 check が落ちた PR への知らせは、人が見る label と、AI が判定していないことを書く", async () => {
    const { call, writes } = fakeGitHub({
      "/pulls/7": openPull(),
      [commentsAt(7)]: [],
      "POST /issues/7/assignees": { assignees: [{ login: "owner" }] },
    });
    const failed: Planned = { ...PLANNED, gate: "unjudged", notes: ["必須 check lint が failure"] };
    await notify(call, failed, undecided("必須 check が落ちた"), "owner", { ...RUN, coverage: "" });
    expect(writes).toEqual([
      ["POST /issues/7/assignees", { assignees: ["owner"] }],
      ["POST /issues/7/labels", { labels: ["dependabot-needs-human"] }],
      [
        "POST /issues/7/comments",
        {
          body: [
            `<!-- dependabot-review: ${HEAD} unjudged -->`,
            `**判定: なし (人が見る)** (commit ${HEAD})`,
            "",
            "- `必須 check が落ちた`",
            "",
            "必須 check が落ちたので、AI の判定はしていない。check が通れば判定する。",
            "",
            "- `必須 check lint が failure`",
            "",
            "この判定では merge しない。判定をやり直すには、この comment を消して workflow を手で起動する。`APPROVE` が誤りなら、label `dependabot-approve-wrong` を付ける。[今回の run](https://example.com/run)",
          ].join("\n"),
        },
      ],
    ]);
  });

  test.each([
    ["同じ head に知らせた後", { [commentsAt(7)]: [NOTICE] }],
    [
      "知らせた印が 2 page 目にある時",
      { [commentsAt(7)]: Array.from({ length: 100 }, () => ({})), [commentsAt(7, 2)]: [NOTICE] },
    ],
    ["判定の後に head が変わった時", { "/pulls/7": openPull({ head: { sha: "newer" } }) }],
    ["PR が閉じた後", { "/pulls/7": openPull({ state: "closed" }) }],
  ])("%sは、何も書かない", async (_, over) => {
    expect(await notified(over)).toEqual([]);
  });

  test.each([
    ["ほかの人が同じ印を書いた comment", { ...NOTICE, user: { login: "someone" } }],
    ["前の head への知らせ", { ...NOTICE, body: noticeMarkOf({ head: "older", kind: "judged" }) }],
    ["印を引用しただけの知らせ", { ...NOTICE, body: `> ${NOTICE.body}` }],
  ])("%sは、知らせた印と数えない", async (_, comment) => {
    expect(await notified({ [commentsAt(7)]: [comment] })).not.toEqual([]);
  });

  const MERGED = { state: "closed", merged: true, merged_by: { type: "Bot" } };
  test.each([
    ["merge した時", { result: "success", refusal: "" }, MERGED, "自動で merge した"],
    ["merge の応答だけを失った時", { result: "failure", refusal: "" }, MERGED, "自動で merge した"],
    ["merge に失敗した時", { result: "failure", refusal: "" }, {}, "失敗した"],
    ["merge を見送った時", { result: "success", refusal: "`理由`" }, {}, "しなかった: `'理由'`"],
    ["merge の job が動かない時", { result: "skipped", refusal: "" }, {}, "では merge しない"],
  ])("%sは、結果を comment に書いて人へ知らせる", async (_, merge, pull, text) => {
    const writes = new Map(await notified({ "/pulls/7": openPull(pull) }, APPROVED, merge));
    expect(JSON.stringify(writes.get("POST /issues/7/comments"))).toContain(text);
  });

  test.each([
    ["merge の job が動かない間に", SKIPPED],
    ["merge の job が見送った後に", { result: "success", refusal: "閉じている" }],
  ])("%s人が merge した PR には、何も書かない", async (_, merge) => {
    const pull = openPull({ ...MERGED, merged_by: { type: "User" } });
    expect(await notified({ "/pulls/7": pull }, APPROVED, merge)).toEqual([]);
  });

  test("merge に失敗したと書いた後でも、やり直して merge できたら、そのことを書く", async () => {
    const over = { "/pulls/7": openPull(MERGED), [commentsAt(7)]: [NOTICE] };
    expect(await notified(over, APPROVED, { result: "success", refusal: "" })).not.toEqual([]);
  });

  test("assignee を付けられなければ、comment を書かずに落ちる (GitHub は、付けられない名前を黙って捨てる)", async () => {
    await expect(notified({ "POST /issues/7/assignees": { assignees: [] } })).rejects.toThrow(
      "owner",
    );
  });
});

const candidatePull = (number: number, head: string, labels: readonly object[] = []): Responses => {
  const lockWith = (version: string) =>
    encodedFile({
      lockfileVersion: 1,
      workspaces: { "": { name: "app", devDependencies: { oxlint: "^1.0.0" } } },
      packages: { oxlint: [`oxlint@${version}`, "", {}, `sha512-${version}`] },
    });
  return {
    [`/pulls/${number}`]: {
      ...openPull({ head: { sha: head }, base: { ref: "main" }, labels }),
      user: { login: "dependabot[bot]" },
    },
    [commentsAt(number)]: [],
    "/branches/main": { protection: { required_status_checks: { contexts: ["check"] } } },
    [`/commits/${head}/check-runs?per_page=100`]: {
      check_runs: [{ name: "check", conclusion: "success" }],
      total_count: 1,
    },
    [`/compare/main...${head}?per_page=100`]: {
      base_commit: { sha: "main-sha" },
      merge_base_commit: { sha: "base-sha" },
      total_commits: 1,
      commits: [commitSignedBy("dependabot[bot]", head)],
      files: [{ filename: "bun.lock", status: "modified" }],
    },
    "/contents/bun.lock?ref=main-sha": lockWith("1.1.0"),
    "/contents/bun.lock?ref=base-sha": lockWith("1.1.0"),
    [`/contents/bun.lock?ref=${head}`]: lockWith("1.2.0"),
  };
};

describe("merge してよいかの最後の判断", () => {
  const CANDIDATE: Planned = { ...PLANNED, gate: "candidate", notes: [] };
  const judge = (over: Responses = {}, planned = CANDIDATE) =>
    refusalOf(fakeGitHub({ ...candidatePull(7, HEAD), ...over }).call, planned, APPROVED, "0");

  test("関門の候補で、判定が APPROVE で、commit が判定した時のままなら、断らない", async () => {
    expect(await judge()).toBe("");
  });

  test.each([
    ["範囲の外の PR", PLANNED, APPROVED],
    ["CI が落ちた PR", { ...PLANNED, gate: "unjudged" as const }, APPROVED],
    ["NEEDS_HUMAN", CANDIDATE, { ...APPROVED, verdict: "NEEDS_HUMAN" as const }],
    ["REQUEST_CHANGES", CANDIDATE, { ...APPROVED, verdict: "REQUEST_CHANGES" as const }],
    ["読めない判定", CANDIDATE, judgementOf("")],
  ])("%sは断る", async (_, planned, judgement) => {
    const { call } = fakeGitHub(candidatePull(7, HEAD));
    expect(await refusalOf(call, planned, judgement, "0")).not.toBe("");
  });

  test("判定の後に commit が変わった PR は断る", async () => {
    expect(await judge(candidatePull(7, "newer"))).toContain("commit が変わった");
  });

  test("判定の後に main の bun.lock が変わった PR は断る", async () => {
    const lock = encodedFile({ lockfileVersion: 1, workspaces: {}, packages: {} });
    expect(await judge({ "/contents/bun.lock?ref=main-sha": lock })).toContain(
      "条件を満たさなくなった",
    );
  });

  test.each([
    ["dependabot-approve-wrong"],
    ["dependabot-needs-human"],
    ["dependabot-request-changes"],
  ])(
    "人が見る label %s が付いた PR は、commit が変わって判定が APPROVE になっても、人が外すまで断る",
    async (name) => {
      expect(await judge(candidatePull(7, HEAD, [{ name }]))).toContain(name);
    },
  );

  test.each([["1"], [""]])("判定に渡せなかった file の数が %p なら断る", async (unread) => {
    const { call } = fakeGitHub(candidatePull(7, HEAD));
    expect(await refusalOf(call, CANDIDATE, APPROVED, unread)).toContain("渡せなかった");
  });
});

describe("今回の run で扱う PR の選び方", () => {
  const listOfPulls = "/issues?creator=dependabot%5Bbot%5D&state=open&per_page=100";
  const headOf = (number: number) => `head-${number}`;
  const pullWith = (
    number: number,
    conclusion: string | null,
    comments: readonly object[] = [],
  ) => ({
    [`/pulls/${number}`]: {
      state: "open",
      base: { ref: "main" },
      head: { sha: headOf(number) },
    },
    [commentsAt(number)]: comments,
    [`/commits/${headOf(number)}/check-runs?per_page=100`]: {
      check_runs: [{ name: "check", conclusion }],
      total_count: 1,
    },
  });
  const planned = async (numbers: readonly number[], responses: Responses) =>
    (
      await planOf(
        fakeGitHub({
          [listOfPulls]: numbers.map((number) => ({ number })),
          "/branches/main": { protection: { required_status_checks: { contexts: ["check"] } } },
          ...responses,
        }).call,
        false,
      )
    ).pulls.map(({ number, gate }) => [number, gate]);

  test("必須 check が落ちた PR は判定なしで知らせ、終わっていない PR は次の回に回し、知らせた PR は飛ばす", async () => {
    const mark = { ...NOTICE, body: noticeMarkOf({ head: headOf(4), kind: "judged" }) };
    expect(
      await planned([4, 3, 2, 1], {
        ...pullWith(1, "success"),
        ...pullWith(2, "failure"),
        ...pullWith(3, null),
        ...pullWith(4, "success", [mark]),
      }),
    ).toEqual([
      [2, "unjudged"],
      [1, "outside"],
    ]);
  });

  test("必須 check の 1 つが落ちれば、残りが終わっていなくても判定なしで知らせる", async () => {
    const runs = {
      check_runs: [
        { name: "check", conclusion: "failure" },
        { name: "lint", conclusion: null },
      ],
      total_count: 2,
    };
    expect(
      await planned([1], {
        ...pullWith(1, "failure"),
        "/branches/main": {
          protection: { required_status_checks: { contexts: ["check", "lint"] } },
        },
        [`/commits/${headOf(1)}/check-runs?per_page=100`]: runs,
      }),
    ).toEqual([[1, "unjudged"]]);
  });

  test("判定は 1 回に 5 件までで、番号の小さい順に選ぶ。判定しない知らせは数えない", async () => {
    const numbers = [8, 7, 6, 5, 4, 3, 2, 1];
    const responses = numbers
      .map((number) => pullWith(number, number === 8 ? "failure" : "success"))
      .reduce<Responses>((all, each) => ({ ...all, ...each }), {});
    expect((await planned(numbers, responses)).map(([number]) => number)).toEqual([
      8, 1, 2, 3, 4, 5,
    ]);
  });

  test("自動の merge の候補は 1 回に 1 件だけ判定する (残りも判定すると、知らせた印が付いて merge の機会を失う)", async () => {
    const responses = { ...candidatePull(1, headOf(1)), ...candidatePull(2, headOf(2)) };
    expect(await planned([2, 1], responses)).toEqual([[1, "candidate"]]);
  });

  test("main の bun.lock が変わっただけの PR は、判定せずに rebase を待つ (判定すると、知らせた印が付いて merge の機会を失う)", async () => {
    const lock = encodedFile({ lockfileVersion: 1, workspaces: {}, packages: {} });
    const stale = { ...candidatePull(1, headOf(1)), "/contents/bun.lock?ref=main-sha": lock };
    expect(await planned([1], stale)).toEqual([]);
  });

  test("CI が落ちた知らせは 1 度だけにし、同じ head の check が後から通れば判定する", async () => {
    const failedMark = { ...NOTICE, body: noticeMarkOf({ head: headOf(1), kind: "unjudged" }) };
    expect(await planned([1], pullWith(1, "failure", [failedMark]))).toEqual([]);
    expect(await planned([1], pullWith(1, "success", [failedMark]))).toEqual([[1, "outside"]]);
  });

  test("check を読めない時は知らせず、次の回に読み直す (一時の障害で、判定しない PR を作らない)", async () => {
    const { [`/commits/${headOf(1)}/check-runs?per_page=100`]: _, ...unreadable } = pullWith(
      1,
      "success",
    );
    expect(await planned([1], unreadable)).toEqual([]);
  });

  test("PR の一覧が 1 page に収まらなければ落ちる", async () => {
    const numbers = Array.from({ length: 100 }, (_, index) => index);
    await expect(planned(numbers, {})).rejects.toThrow("すべては読めない");
  });

  test("job の間で渡す JSON は、形が違えば落ちる", () => {
    expect(plannedOf(JSON.stringify(PLANNED))).toEqual(PLANNED);
    expect(() => plannedOf(JSON.stringify({ ...PLANNED, gate: "approved" }))).toThrow("形が違う");
  });
});

describe("判定の資料", () => {
  test.each([
    ["@biomejs/cli-darwin-arm64", "biome", true],
    ["@fallow-cli/linux-x64-gnu", "fallow", true],
    ["playwright-core", "lib/ffmpeg.wasm", true],
    ["oxlint", "dist/lint.js", false],
    ["linuxify", "index.js", false],
  ])("%s の %s を読めないことは、見込みどおりか: %p", (name, entry, expected) => {
    expect(isExpectedBinary(name, entry)).toBe(expected);
  });

  const OLD = "a".repeat(40);
  const NEW = "b".repeat(40);
  const usesPatch = `-      - uses: actions/checkout@${OLD} # v6\n+      - uses: actions/checkout@${NEW} # v7`;

  test("GitHub Actions の PR からは、変わる前と後の commit の組を読む", () => {
    expect(movedActionsIn(`${usesPatch}\n${usesPatch}\n+  - uses: other/new@${NEW}`)).toEqual([
      { repository: "actions/checkout", range: `${OLD}...${NEW}` },
    ]);
  });

  const locked = (packages: Readonly<Record<string, string>>) =>
    lockfileOf(
      JSON.stringify({
        lockfileVersion: 1,
        workspaces: { "": { name: "app" } },
        packages: Object.fromEntries(
          Object.entries(packages).map(([path, id]) => [path, [id, "", {}, `sha512-${id}`]]),
        ),
      }),
    );
  test.each([
    [
      "上がった先の版が、ほかの所に前から在っても両方を出す",
      { x: "x@1.0.0", "a/x": "x@2.0.0", "b/x": "x@1.0.0" },
      { x: "x@2.0.0", "b/x": "x@1.0.0" },
      ["old/x x@1.0.0", "new/x x@2.0.0"],
    ],
    [
      "置き場所と版が一緒に変わった package は、前の版と組にする",
      { "a/x": "x@1.0.0" },
      { x: "x@2.0.0" },
      ["old/x x@1.0.0", "new/x x@2.0.0"],
    ],
    ["置き場所だけが変わった package は出さない", { "a/x": "x@1.0.0" }, { x: "x@1.0.0" }, []],
    ["新しく入る package は、新しい版だけを出す", {}, { x: "x@1.0.0" }, ["new/x x@1.0.0"]],
    ["消える package は出さない", { x: "x@1.0.0" }, {}, []],
  ])("比べる package の選び方: %s", (_, base, head, expected) => {
    expect(
      changedPackagesOf(locked(base), locked(head)).map(
        ({ directory, name, version }) => `${directory} ${name}@${version}`,
      ),
    ).toEqual(expected);
  });

  const lockWith = (version: string) =>
    encodedFile({
      lockfileVersion: 1,
      workspaces: { "": { name: "app", dependencies: { "@s/pg": "^1.0.0", same: "1.0.0" } } },
      packages: {
        "@s/pg": [`@s/pg@${version}`, "", {}, `sha512-${version}`],
        "@s/pg/inner": [`inner@${version}`, "", {}, `sha512-${version}`],
        binary: [`binary@${version}`, "", {}, `sha512-${version}`],
        same: ["same@1.0.0", "", {}, "sha512-same"],
      },
    });
  const collected = (
    filesOf: (name: string, version: string) => Readonly<Record<string, string>>,
    changedFiles: readonly object[] = [{ filename: "bun.lock", status: "modified" }],
    commits: readonly object[] = [],
  ) =>
    materialOf(
      () =>
        fakeGitHub({
          "/pulls/7": { title: "bump", body: "release note" },
          "/compare/main...head-sha": {
            merge_base_commit: { sha: "base" },
            commits,
            files: changedFiles,
          },
          "/contents/bun.lock?ref=base": lockWith("1.0.0"),
          [`/contents/bun.lock?ref=${HEAD}`]: lockWith("1.1.0"),
        }).call,
      (name, version) =>
        name === "binary"
          ? Promise.resolve(undefined)
          : new Bun.Archive(filesOf(name, version)).bytes(),
      PLANNED,
    );

  test("版が変わる package の中身を、間接の依存も含めて旧い版と新しい版で並べ、大きい file と package は名前だけを残す", async () => {
    const material = await collected((name, version) => ({
      "package/index.js": `${name} ${version}`,
      "package/big.js": "x".repeat(5_000_001),
    }));
    const textAt = (path: string) => new Response(material.get(path)).text();
    expect(await textAt("old/@s+pg/package/index.js")).toBe("@s/pg 1.0.0");
    expect(await textAt("new/@s+pg/package/index.js")).toBe("@s/pg 1.1.0");
    expect(await textAt("new/@s+pg+inner/package/index.js")).toBe("inner 1.1.0");
    expect(await textAt("unread.md")).toContain("new/@s+pg/package/big.js");
    expect(await textAt("unread.md")).toContain("new/binary (binary@1.1.0)");
    expect([...material.keys()].filter((path) => /same|big|binary/.test(path))).toEqual([]);
  });

  test.each([["../../gate.md"], ["package/../../other/index.js"], ["/etc/x"]])(
    "package の中の file が自分の dir の外 %s を指せば落ちる (Bun.Archive は .. を残すので、ほかの資料や .git を書き換えられる)",
    async (path) => {
      await expect(collected(() => ({ [path]: "x" }))).rejects.toThrow("外を指す");
    },
  );

  test("同じ file を指す path が 2 つある package は落ちる (install される方と、判定に見せる方がずれる)", async () => {
    const files = () => ({ "package/index.js": "a", "package/./index.js": "b" });
    await expect(collected(files)).rejects.toThrow("2 つある");
  });

  test("検索を途中で止める物と、検索から file を隠す物は、検索できる形で残す", async () => {
    const material = await collected(() => ({
      "package/nul.js": "a\0fetch()",
      "package/index.js.map": "{}",
      "package/.ignore": "payload.js",
    }));
    const paths = [...material.keys()].filter((path) => path.startsWith("new/@s+pg/"));
    expect(paths).toEqual(["new/@s+pg/package/.ignore.txt"]);
    const textAt = (path: string) => new Response(material.get(path)).text();
    expect(await textAt("unread.md")).toContain("new/@s+pg/package/nul.js");
    expect(await textAt("unread.md")).not.toContain(".map");
    expect(await textAt("skipped.md")).toContain("new/@s+pg/package/index.js.map");
  });

  test("GitHub の差分が 300 file で切れた時は、続きがあると資料に書く", async () => {
    const files = Array.from({ length: 300 }, () => ({ filename: "a", status: "modified" }));
    expect((await collected(() => ({ "a.js": "x" }), files)).get("pull.diff")).toContain(
      "続きがある",
    );
  });

  test("自動の修復が足した commit だけを、資料に名指しする (GitHub Actions の更新も lockfile の外を変えるので、path では見分けられない)", async () => {
    const commits = ["dependabot[bot]", "taimei-auth-dependabot-merge[bot]"].map((login) =>
      commitSignedBy(login),
    );
    const repairs = async (all: readonly object[]) =>
      (await collected(() => ({ "a.js": "x" }), undefined, all)).get("repair.md");
    expect(await repairs(commits)).toBe("- commit-of-taimei-auth-dependabot-merge[bot]");
    expect(await repairs(commits.slice(0, 1))).toBe("");
  });

  test("資料の path は、置き場の中に解決する", () => {
    expect(pathInside("/tmp/material", "new/x/a.js")).toBe("/tmp/material/new/x/a.js");
  });
});

describe("判定する workflow の権限", () => {
  const jobs = workflowFileNames()
    .toSorted()
    .flatMap((name) =>
      Object.entries(workflowFile(name).jobs).map(([jobName, job]) => ({
        at: `${name}#${jobName}`,
        job,
      })),
    );
  const claudeJobs = jobs.filter(({ job }) =>
    job.steps?.some(({ uses }) => uses?.startsWith("anthropics/")),
  );
  const pullWorkflow = workflowFile("dependabot-review-pull.yml");
  const claude = stepsOf(pullWorkflow, "judge").find(({ id }) => id === "claude")?.with ?? {};
  const claudeArgs = String(claude.claude_args);

  test("Claude を動かす job はどれも、権限を名指しし、書き込みの権限を持たない", () => {
    expect(claudeJobs.map(({ at }) => at)).toEqual([
      "dependabot-repair-pull.yml#repair",
      "dependabot-review-pull.yml#judge",
    ]);
    for (const { job } of claudeJobs) {
      expect(new Set(Object.values(job.permissions ?? { all: "default" }))).toEqual(
        new Set(["read"]),
      );
    }
  });

  test("Claude の token は、Claude を動かす job と、それを呼ぶ所にだけ渡る", () => {
    expect(
      jobs
        .filter(({ job }) => JSON.stringify(job).includes("CLAUDE_CODE_OAUTH_TOKEN"))
        .map(({ at }) => at),
    ).toEqual([
      "dependabot-repair-pull.yml#repair",
      "dependabot-review-pull.yml#judge",
      "dependabot-review.yml#review",
      "dependabot-review.yml#repair",
    ]);
  });

  test("App の鍵は、merge の job、修復を commit する job と、それらを呼ぶ所にだけ渡る (Claude の job に渡さない)", () => {
    expect(
      jobs
        .filter(({ job }) => JSON.stringify(job).includes("DEPENDABOT_MERGE_APP"))
        .map(({ at }) => at),
    ).toEqual([
      "dependabot-repair-pull.yml#publish",
      "dependabot-review-pull.yml#merge",
      "dependabot-review.yml#review",
      "dependabot-review.yml#repair",
    ]);
  });

  test("merge の job は、変数が on で関門の候補の時だけ動き、断られなければ App の token を作って、判定した commit を merge する", () => {
    const allowed = "steps.decide.outputs.allowed == 'true'";
    expect(pullWorkflow.jobs.merge).toMatchObject({
      needs: "judge",
      if: "vars.DEPENDABOT_AUTO_MERGE == 'on' && fromJSON(inputs.pull).gate == 'candidate'",
    });
    expect(stepsOf(pullWorkflow, "merge").slice(-3)).toMatchObject([
      { id: "decide", run: expect.stringContaining("bun scripts/dependabot-merge.ts ") },
      { id: "app", if: allowed },
      {
        if: allowed,
        env: { HEAD: `\${{ fromJSON(inputs.pull).head }}` },
        run: expect.stringMatching(/ -f sha="\$HEAD"$/),
      },
    ]);
  });

  test("Claude は、作業 dir の file を読む道具だけを持つ (公開の PR に答えを書くので、token を読む道と外へ送る道を渡さない)", () => {
    expect(claudeArgs).toContain('--tools "Read,Grep,Glob"\n');
    expect(claudeArgs).toContain('--disallowedTools "mcp__*"\n');
    expect(claudeArgs).toContain("--permission-mode dontAsk\n");
    expect(claudeArgs).toContain("--setting-sources user\n");
    expect(claudeArgs).toContain("--strict-mcp-config\n");
    expect(claudeArgs).not.toContain("--allowedTools");
    expect(JSON.parse(String(claude.settings))).toEqual({
      permissions: { blockReadsOutsideWorkingDirectories: true, deny: ["Read(./.git/**)"] },
    });
  });

  test("資料は checkout の外に置いて読ませる (中に置くと、検索が .gitignore の dist/ を飛ばす)", () => {
    const material = stepsOf(pullWorkflow, "judge").find(({ id }) => id === "material");
    expect(material?.run).toContain('dependabot-material.ts "$RUNNER_TEMP/dependabot-material"');
    expect(claudeArgs).toContain(`--add-dir \${{ runner.temp }}/dependabot-material\n`);
  });

  test("Claude に返させる値は、通知の script が読む値と同じである", () => {
    const [, schema = "{}"] = /--json-schema '(.*)'/.exec(claudeArgs) ?? [];
    expect(JSON.parse(schema)).toMatchObject({
      properties: { verdict: { enum: [...VERDICTS] } },
    });
  });

  test("判定が落ちた時も通知は走る", () => {
    expect(pullWorkflow.jobs.notify?.needs).toEqual(["judge", "merge"]);
    expect(pullWorkflow.jobs.notify?.if).toBe(`\${{ !cancelled() }}`);
  });

  test("checkout はどれも main のままで、PR の code を取り出さない", () => {
    const checkouts = ["dependabot-review.yml", "dependabot-review-pull.yml"]
      .flatMap((name) => stepsOf(workflowFile(name)))
      .filter(({ uses }) => uses?.startsWith("actions/checkout@"));
    expect(checkouts.map((step) => step.with)).toEqual(
      Array.from({ length: 4 }, () => ({ "persist-credentials": false })),
    );
    expect(workflowFile("dependabot-review.yml").jobs.gate?.if).toBe(
      "github.ref == 'refs/heads/main'",
    );
  });
});
