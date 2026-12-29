import { describe, expect, test } from "bun:test";
import { type Gate, gateOf } from "../../scripts/dependabot-gate";
import { decodeJsonc, UnknownRecord } from "./config-invariant-helpers";
import { encodedFile, fakeGitHub, type Responses } from "./fake-github";
import { readRepoFile } from "./source-scan";

const HEAD = "head-sha";
const BASE = "base-sha";
const MAIN = "main-sha";
const REQUIRED = ["check", "lint"];

type Entry = readonly [id: string, metadata?: object, integrity?: string];
type Packages = Readonly<Record<string, Entry>>;
type Root = Readonly<{
  dependencies: Readonly<Record<string, string>>;
  devDependencies: Readonly<Record<string, string>>;
}>;

const ROOT: Root = {
  dependencies: { pg: "^8.0.0", sdk: "workspace:*" },
  devDependencies: { oxlint: "^1.90.0", "@types/pg": "^8.20.0", fallow: "0.9.0", vite: "^8.4.2" },
};
const SDK = {
  name: "sdk",
  dependencies: { nanoid: "^5.0.0" },
  peerDependencies: { effect: "^4.0.0" },
  optionalPeers: ["effect"],
};
const PACKAGES: Packages = {
  oxlint: ["oxlint@1.90.0", { optionalDependencies: { "@oxlint/linux": "1.90.0" } }],
  "@oxlint/linux": ["@oxlint/linux@1.90.0"],
  "@types/pg": ["@types/pg@8.20.0", { dependencies: { "pg-protocol": "*" } }],
  fallow: ["fallow@0.9.0"],
  vite: ["vite@8.4.2", { dependencies: { rolldown: "1.0.0" } }],
  rolldown: ["rolldown@1.0.0"],
  pg: [
    "pg@8.16.3",
    {
      dependencies: { "pg-protocol": "^1.0.0" },
      peerDependencies: { "pg-native": ">=3.0.0", "@types/pg": "*" },
      optionalPeers: ["pg-native", "@types/pg"],
    },
  ],
  "pg-protocol": ["pg-protocol@1.13.0"],
  "sdk/nanoid": ["nanoid@5.1.11", { dependencies: { tiny: "^1.0.0" } }],
  tiny: ["tiny@1.0.0"],
};

const lockfileOf = (root: Root, packages: Packages) => ({
  lockfileVersion: 1,
  workspaces: { "": { name: "app", ...root }, "packages/sdk": SDK },
  packages: {
    sdk: ["sdk@workspace:packages/sdk"],
    ...Object.fromEntries(
      Object.entries(packages).map(([path, [id, metadata = {}, integrity = `sha512-${id}`]]) => [
        path,
        [id, "", metadata, integrity],
      ]),
    ),
  },
});

const commit = {
  sha: "commit-sha",
  author: { login: "dependabot[bot]" },
  committer: { login: "web-flow" },
  commit: { verification: { verified: true } },
};
const succeeded = (name: string) => ({ name, conclusion: "success" });
const lintConcluded = (conclusion: string | null) => ({
  runs: [succeeded("check"), { name: "lint", conclusion }],
});
const modified = (filename: string) => ({ filename, status: "modified" });

const LISTED_ROOT: Root = {
  ...ROOT,
  devDependencies: { ...ROOT.devDependencies, oxlint: "^1.91.0" },
};
const LISTED_PACKAGES: Packages = {
  ...PACKAGES,
  oxlint: ["oxlint@1.91.0", { optionalDependencies: { "@oxlint/linux": "1.91.0" } }],
  "@oxlint/linux": ["@oxlint/linux@1.91.0"],
};

const PULL_REQUEST = {
  pull: {
    state: "open",
    user: { login: "dependabot[bot]" },
    base: { ref: "main" },
    head: { sha: HEAD },
    labels: [],
  } as object,
  commits: [commit] as readonly object[],
  totalCommits: 1,
  totalRuns: undefined as number | undefined,
  files: [modified("package.json"), modified("bun.lock")] as readonly object[],
  runs: REQUIRED.map(succeeded) as readonly object[],
  required: REQUIRED as readonly string[],
  headManifest: {} as object,
  baseLock: lockfileOf(ROOT, PACKAGES) as object,
  headLock: lockfileOf(LISTED_ROOT, LISTED_PACKAGES) as object,
  mainLock: undefined as object | undefined,
};
type PullRequest = typeof PULL_REQUEST;

const judge = (over: Partial<PullRequest> = {}): Promise<Gate> => {
  const pr = { ...PULL_REQUEST, ...over };
  const manifest = { name: "app", ...ROOT };
  const responses: Responses = {
    "/pulls/7": pr.pull,
    [`/compare/main...${HEAD}?per_page=100`]: {
      base_commit: { sha: MAIN },
      merge_base_commit: { sha: BASE },
      commits: pr.commits,
      total_commits: pr.totalCommits,
      files: pr.files,
    },
    [`/commits/${HEAD}/check-runs?per_page=100`]: {
      check_runs: pr.runs,
      total_count: pr.totalRuns ?? pr.runs.length,
    },
    "/branches/main": { protection: { required_status_checks: { contexts: pr.required } } },
    [`/contents/package.json?ref=${BASE}`]: encodedFile(manifest),
    [`/contents/package.json?ref=${HEAD}`]: encodedFile({
      ...manifest,
      devDependencies: LISTED_ROOT.devDependencies,
      ...pr.headManifest,
    }),
    [`/contents/bun.lock?ref=${BASE}`]: encodedFile(pr.baseLock),
    [`/contents/bun.lock?ref=${MAIN}`]: encodedFile(pr.mainLock ?? pr.baseLock),
    [`/contents/bun.lock?ref=${HEAD}`]: encodedFile(pr.headLock),
  };
  return gateOf(fakeGitHub(responses).call, "7");
};

const rulesOf = (gate: Gate) =>
  gate.kind === "candidate" ? [] : [...new Set(gate.reasons.map(({ rule }) => rule))];

const upgraded = (
  devDependencies: Readonly<Record<string, string>>,
  packages: Packages,
): Partial<PullRequest> => ({
  headLock: lockfileOf(
    { ...ROOT, devDependencies: { ...ROOT.devDependencies, ...devDependencies } },
    { ...PACKAGES, ...packages },
  ),
});

const oxlintTo = (version: string) =>
  upgraded({ oxlint: version }, { oxlint: [`oxlint@${version}`] });

test("許可リストの依存の minor だけを上げ、必須 check がすべて通った Dependabot の PR は、読んだ head の候補になる", async () => {
  expect(await judge()).toEqual({ kind: "candidate", head: HEAD });
});

describe("条件を 1 つ破った PR は、その条件の理由で人へ回る", () => {
  test.each<[string, Partial<PullRequest>, string, string]>([
    [
      "PR を人が作った",
      { pull: { ...PULL_REQUEST.pull, user: { login: "someone" } } },
      "author",
      "PR の作成者",
    ],
    [
      "人が見る label が付いている",
      { pull: { ...PULL_REQUEST.pull, labels: [{ name: "dependabot-request-changes" }] } },
      "label",
      "dependabot-request-changes",
    ],
    [
      "node_modules/.bin の command が増える",
      upgraded(
        { oxlint: "^1.91.0" },
        {
          oxlint: ["oxlint@1.91.0", { bin: { wrangler: "x.js" } }],
          "@oxlint/linux": ["@oxlint/linux@1.90.0"],
        },
      ),
      "command",
      "wrangler (oxlint)",
    ],
    [
      "人が作った commit が混ざる",
      { commits: [commit, { ...commit, author: { login: "someone" } }], totalCommits: 2 },
      "author",
      "commit-sha",
    ],
    [
      "Dependabot の名前を書いた commit を、人が push した",
      { commits: [{ ...commit, committer: { login: "someone" } }] },
      "author",
      "commit-sha",
    ],
    [
      "commit に GitHub の署名が無い",
      { commits: [{ ...commit, commit: { verification: { verified: false } } }] },
      "author",
      "commit-sha",
    ],
    [
      "workflow の file も変わる",
      { files: [...PULL_REQUEST.files, modified(".github/workflows/ci.yml")] },
      "files",
      ".github/workflows/ci.yml",
    ],
    [
      "package.json を新しく足す",
      {
        files: [...PULL_REQUEST.files, { filename: "packages/new/package.json", status: "added" }],
      },
      "files",
      "packages/new/package.json",
    ],
    [
      "package.json の script が変わる",
      { headManifest: { scripts: { check: "true" } } },
      "files",
      "devDependencies の外",
    ],
    ["必須 check が落ちた", lintConcluded("failure"), "checks", "lint が failure"],
    ["必須 check が終わっていない", lintConcluded(null), "checks", "lint が終わっていない"],
    ["必須 check が 1 つ無い", { runs: [succeeded("check")] }, "checks", "lint が無い"],
    ["必須 check が skip された", lintConcluded("skipped"), "checks", "lint が skipped"],
    [
      "同じ名前の check の 1 つが落ちた",
      { runs: [...PULL_REQUEST.runs, { name: "lint", conclusion: "failure" }] },
      "checks",
      "lint が failure",
    ],
    [
      "直接の依存の版が 1 つも変わらない",
      { headLock: PULL_REQUEST.baseLock },
      "scope",
      "直接の依存が無い",
    ],
    ["major が上がる", oxlintTo("2.0.0"), "bump", "oxlint@1.90.0 → oxlint@2.0.0"],
    ["0.x が上がる", upgraded({ fallow: "0.9.1" }, { fallow: ["fallow@0.9.1"] }), "bump", "fallow"],
    ["版が下がる", oxlintTo("1.89.9"), "bump", "oxlint@1.90.0 → oxlint@1.89.9"],
    ["prerelease へ上がる", oxlintTo("1.91.0-beta.1"), "bump", "1.91.0-beta.1"],
    [
      "許可リストの名前で、別の package を入れる",
      upgraded({ oxlint: "npm:evil@1.91.0" }, { oxlint: ["evil@1.91.0"] }),
      "bump",
      "evil@1.91.0",
    ],
  ])("%s", async (_, over, rule, shown) => {
    const gate = await judge(over);
    expect(rulesOf(gate)).toEqual<unknown>([rule]);
    expect(JSON.stringify(gate)).toContain(shown);
  });

  test("分岐の後に、main の bun.lock が変わった", async () => {
    const mainLock = lockfileOf(ROOT, { ...PACKAGES, tiny: ["tiny@1.0.1"] });
    expect(rulesOf(await judge({ mainLock }))).toEqual(["stale"]);
  });

  test("許可リストに無い開発用の依存が上がる", async () => {
    const gate = await judge(
      upgraded(
        { vite: "^8.4.3" },
        { vite: ["vite@8.4.3", { dependencies: { rolldown: "1.0.0" } }] },
      ),
    );
    expect(rulesOf(gate)).toEqual(["scope", "beyond"]);
  });
});

describe("許可リストの依存だけを上げても、許可リストの外の依存の先が変われば人へ回る", () => {
  const typesOfPg: Packages = {
    "@types/pg": ["@types/pg@8.21.0", { dependencies: { "pg-protocol": "*" } }],
  };

  test.each<[string, Packages]>([
    ["本番の依存の先の版が上がる", { "pg-protocol": ["pg-protocol@1.14.0"] }],
    ["本番の依存の下に、別の版が置かれる", { "pg/pg-protocol": ["pg-protocol@1.14.0"] }],
    ["版は同じで integrity が違う", { "pg-protocol": ["pg-protocol@1.13.0", {}, "sha512-other"] }],
    ["workspace の package の本番の依存の先が上がる", { tiny: ["tiny@1.0.1"] }],
    ["本番の画面を build する vite の先が上がる", { rolldown: ["rolldown@1.0.1"] }],
  ])("%s", async (_, packages) => {
    const gate = await judge(upgraded({ "@types/pg": "^8.21.0" }, { ...typesOfPg, ...packages }));
    expect(rulesOf(gate)).toEqual(["beyond"]);
  });

  test("許可リストの名前でも、本番の依存に置いた物が上がれば人へ回る", async () => {
    const lockWith = (version: string) =>
      lockfileOf(
        { ...ROOT, dependencies: { ...ROOT.dependencies, "@types/qrcode": `^${version}` } },
        { ...PACKAGES, "@types/qrcode": [`@types/qrcode@${version}`] },
      );
    const gate = await judge({ baseLock: lockWith("1.5.5"), headLock: lockWith("1.5.6") });
    expect(rulesOf(gate)).toEqual(["beyond"]);
  });

  test("版の一覧が同じでも、本番の依存が使う版が入れ替わる時は人へ回る", async () => {
    const [older, newer]: readonly Entry[] = [["pg-protocol@1.13.0"], ["pg-protocol@1.14.0"]];
    const vite: Entry = ["vite@8.4.2", { dependencies: { "pg-protocol": "*" } }];
    const gate = await judge({
      baseLock: lockfileOf(ROOT, {
        ...PACKAGES,
        vite,
        "pg-protocol": older,
        "vite/pg-protocol": newer,
      }),
      headLock: lockfileOf(LISTED_ROOT, {
        ...LISTED_PACKAGES,
        vite,
        "pg-protocol": newer,
        "vite/pg-protocol": older,
      }),
    });
    expect(rulesOf(gate)).toEqual(["beyond"]);
    expect(JSON.stringify(gate)).toContain("pg@8.16.3 → pg-protocol@1.14.0");
  });

  test("許可リストの依存の先だけが変わる時は候補になる。本番の依存の任意の peer は、本番で動かないのでたどらない", async () => {
    const gate = await judge(
      upgraded(
        { "@types/pg": "^8.21.0" },
        {
          ...typesOfPg,
          "@types/pg/pg-protocol": ["pg-protocol@1.14.0"],
        },
      ),
    );
    expect(gate).toEqual({ kind: "candidate", head: HEAD });
  });
});

describe("読めない物は候補にしない", () => {
  test.each<[string, Partial<PullRequest>, string]>([
    ["GitHub の API が失敗する", { files: [modified("packages/sdk/package.json")] }, "404"],
    ["PR が閉じている", { pull: { ...PULL_REQUEST.pull, state: "closed" } }, "open の PR でない"],
    ["PR が main 向けでない", { pull: { ...PULL_REQUEST.pull, base: { ref: "x" } } }, "main へ"],
    ["必須 check が 1 つも読めない", { required: [] }, "必須 check"],
    ["commit の一部しか返らない", { totalCommits: 101 }, "commit をすべては読めない"],
    ["check の一部しか返らない", { totalRuns: 101 }, "check をすべては読めない"],
    [
      "変わる file が、GitHub の返す上限に届く",
      { files: Array.from({ length: 300 }, () => modified("bun.lock")) },
      "変わる file をすべては読めない",
    ],
    ["commit が無い", { commits: [], totalCommits: 0 }, "commit をすべては読めない"],
    [
      "lockfile の形が新しい",
      { headLock: { ...PULL_REQUEST.headLock, lockfileVersion: 2 } },
      "lockfileVersion",
    ],
    [
      "lockfile に packages が無い",
      { headLock: { lockfileVersion: 1, workspaces: {} } },
      "packages",
    ],
    [
      "既定の registry でない entry がある",
      {
        headLock: {
          ...lockfileOf(ROOT, PACKAGES),
          packages: { oxlint: ["oxlint@github:x/y#1", {}, "x"] },
        },
      },
      "既定の registry の entry でない",
    ],
    [
      "本番の依存が要る package が lockfile に無い",
      {
        headLock: lockfileOf(ROOT, {
          ...PACKAGES,
          pg: ["pg@8.16.3", { dependencies: { gone: "1" } }],
        }),
      },
      "pg@8.16.3 の依存 gone が無い",
    ],
  ])("%s", async (_, over, shown) => {
    const gate = await judge(over);
    expect(rulesOf(gate)).toEqual(["unreadable"]);
    expect(JSON.stringify(gate)).toContain(shown);
  });
});

describe("必須 check の状態は、ほかの理由と分けて返す (落ちた PR と、まだ終わっていない PR では、知らせ方が違う)", () => {
  const brokenLock = { headLock: { lockfileVersion: 2 } };

  test.each<[string, Partial<PullRequest>, string]>([
    ["すべて通った", brokenLock, "passed"],
    ["1 つ落ちた", { ...brokenLock, ...lintConcluded("failure") }, "failed"],
    ["1 つ終わっていない", { ...brokenLock, ...lintConcluded(null) }, "unfinished"],
    ["1 つ無い", { ...brokenLock, runs: [succeeded("check")] }, "unfinished"],
    [
      "1 つ落ち、1 つ無い",
      { ...brokenLock, runs: [{ name: "lint", conclusion: "failure" }] },
      "failed",
    ],
    ["必須 check を読めない", { required: [] }, "unreadable"],
  ])("%s", async (_, over, checks) => {
    expect(await judge(over)).toMatchObject({ kind: "human", checks });
  });
});

test("この repo の今の bun.lock を読める (読めなくなると、どの PR も人へ回り続ける)", async () => {
  const lock = decodeJsonc(UnknownRecord, readRepoFile("bun.lock"));
  expect(rulesOf(await judge({ baseLock: lock, headLock: lock }))).toEqual(["scope"]);
});
