import { ok as ensure } from "node:assert";
import { argv } from "node:process";
import { isDeepStrictEqual } from "node:util";
import { AUTO_MERGE_DEPENDENCIES } from "./auto-merge-dependencies";
import { lockedIn, LOCKFILE, type Lockfile, lockfileOf } from "./bun-lock";
import { fieldOf } from "./ci-script";
import { LABELS } from "./dependabot-review";
import {
  fileAt,
  type GitHubRepository,
  githubRepository,
  listOf,
  requiredChecks,
  textOf,
} from "./github";

type Rule =
  | "author"
  | "label"
  | "files"
  | "checks"
  | "scope"
  | "bump"
  | "beyond"
  | "command"
  | "stale"
  | "unreadable";
type Reason = Readonly<{ rule: Rule; text: string }>;
type Checks = "passed" | "failed" | "unfinished" | "unreadable";
export type Gate =
  | Readonly<{ kind: "candidate"; head: string }>
  | Readonly<{ kind: "human"; checks: Checks; reasons: readonly [Reason, ...Reason[]] }>;

export const DEPENDABOT = "dependabot[bot]";
const DEPENDENCY_FILE = /^(?:bun\.lock|(?:packages\/[\w.-]+\/)?package\.json)$/;
const FULL_PAGE = 100;
export const COMPARED_FILES_LIMIT = 300;
const INTEGRITY = / sha\d+-\S+/g;
const RELEASED_VERSION = /^[1-9]\d*\.\d+\.\d+$/;
const HUMAN_LABELS: ReadonlyArray<string> = [
  LABELS.APPROVE_WRONG,
  LABELS.NEEDS_HUMAN,
  LABELS.REQUEST_CHANGES,
];
const ABSENT = { name: "", version: "無し", identity: "" };

export const isDependencyFile = (path: string) => DEPENDENCY_FILE.test(path);

export const loginOf = (json: unknown, field: string) => fieldOf(fieldOf(json, field), "login");

export const isCommitBy = (author: string, commit: unknown) =>
  loginOf(commit, "author") === author &&
  loginOf(commit, "committer") === "web-flow" &&
  fieldOf(fieldOf(fieldOf(commit, "commit"), "verification"), "verified") === true;

const reason = (rule: Rule, text: string): Reason => ({ rule, text });

const unreadable = (error: unknown) =>
  reason("unreadable", error instanceof Error ? error.message : String(error));

const isAutoMerged = (name: string) =>
  AUTO_MERGE_DEPENDENCIES.some((pattern) => new Bun.Glob(pattern).match(name));

const directIn = (lock: Lockfile, key: string) => {
  const direct = lock.direct.get(key);
  if (direct === undefined) return { range: "", ...ABSENT };
  const found = lockedIn(lock.packages, direct.from, direct.name);
  return { range: direct.range, ...(found?.locked ?? ABSENT) };
};

const usesBeyondList = (lock: Lockfile): ReadonlySet<string> => {
  const uses = new Set<string>();
  const visited = new Set<string>();
  const visit = (user: string, from: string, name: string, isRequired: boolean) => {
    const found = lockedIn(lock.packages, from, name);
    ensure(
      found !== undefined || !isRequired,
      `${LOCKFILE} に ${user.replaceAll(INTEGRITY, "")} の依存 ${name} が無い`,
    );
    uses.add(`${user} → ${found?.locked.identity ?? `${name} 無し`}`);
    if (found === undefined || visited.has(found.path)) return;
    visited.add(found.path);
    const { identity, needs } = found.locked;
    for (const next of needs.required) visit(identity, found.path, next, true);
    for (const next of needs.optional) visit(identity, found.path, next, false);
  };
  for (const { name, production, from } of lock.direct.values()) {
    if (production || !isAutoMerged(name)) visit(from || "root", from, name, false);
  }
  return uses;
};

const isMinorOrPatch = (from: string, to: string) =>
  RELEASED_VERSION.test(from) &&
  RELEASED_VERSION.test(to) &&
  Bun.semver.order(to, from) === 1 &&
  Bun.semver.satisfies(to, `^${from}`);

const commandsIn = ({ packages }: Lockfile) =>
  new Set(
    [...packages.values()].flatMap(({ name, commands }) =>
      commands.map((command) => `${command} (${name})`),
    ),
  );

const lockReasons = (base: Lockfile, head: Lockfile): ReadonlyArray<Reason> => {
  const changed = [...new Map([...base.direct, ...head.direct])]
    .map(([key, { name }]) => ({ name, from: directIn(base, key), to: directIn(head, key) }))
    .filter(({ from, to }) => from.range !== to.range || from.identity !== to.identity);
  const baseCommands = commandsIn(base);
  const [baseUses, headUses] = [usesBeyondList(base), usesBeyondList(head)];
  const moved = [
    ...[...headUses].filter((use) => !baseUses.has(use)),
    ...[...baseUses].filter((use) => !headUses.has(use)).map((use) => `(前) ${use}`),
  ].map((use) => use.replaceAll(INTEGRITY, ""));
  return [
    ...(changed.length === 0 ? [reason("scope", "版が上がる直接の依存が無い")] : []),
    ...[...new Set(changed.map(({ name }) => name))]
      .filter((name) => !isAutoMerged(name))
      .map((name) => reason("scope", `${name} は許可リストに無い`)),
    ...changed
      .filter(
        ({ name, from, to }) =>
          from.name !== name || to.name !== name || !isMinorOrPatch(from.version, to.version),
      )
      .map(({ name, from, to }) =>
        reason(
          "bump",
          `${name} の ${from.name}@${from.version} → ${to.name}@${to.version} は、同じ package の 1.0 以上の minor か patch でない`,
        ),
      ),
    ...[...commandsIn(head)]
      .filter((command) => !baseCommands.has(command))
      .map((command) => reason("command", `node_modules/.bin の command ${command} が増える`)),
    ...(moved.length > 0
      ? [reason("beyond", `許可リストの外の依存からたどれる版が変わる: ${moved.join("、")}`)]
      : []),
  ];
};

const authorReasons = (pull: unknown, commits: ReadonlyArray<unknown>): ReadonlyArray<Reason> => [
  ...(loginOf(pull, "user") === DEPENDABOT
    ? []
    : [reason("author", "PR の作成者が Dependabot でない")]),
  ...commits
    .filter((commit) => !isCommitBy(DEPENDABOT, commit))
    .map((commit) =>
      reason(
        "author",
        `commit ${textOf(commit, "sha")} は、Dependabot が作り GitHub が署名した物でない`,
      ),
    ),
];

const labelReasons = (pull: unknown): ReadonlyArray<Reason> =>
  listOf(pull, "labels")
    .map((label) => textOf(label, "name"))
    .filter((name) => HUMAN_LABELS.includes(name))
    .map((name) =>
      reason("label", `label ${name} が付いている。人が確かめて外すまで、自動では merge しない`),
    );

export const readRequiredRuns = async (github: GitHubRepository, head: string) => {
  const [listed, required] = await Promise.all([
    github("GET", `/commits/${head}/check-runs?per_page=${FULL_PAGE}`),
    requiredChecks(github),
  ]);
  const runs = listOf(listed, "check_runs");
  ensure(runs.length === fieldOf(listed, "total_count"), "check をすべては読めない");
  ensure(required.length > 0, "main の必須 check が 1 つも読めない");
  return required.map((name) => {
    const named = runs.filter((run) => fieldOf(run, "name") === name);
    const finished = named.filter((run) => fieldOf(run, "conclusion") !== null);
    return {
      name,
      isAbsent: named.length === 0,
      isUnfinished: finished.length < named.length,
      failed: finished.filter((run) => fieldOf(run, "conclusion") !== "success"),
    };
  });
};

const readChecks = async (github: GitHubRepository, head: string) => {
  const judged = (await readRequiredRuns(github, head)).map(
    ({ name, isAbsent, isUnfinished, failed }) => {
      if (failed.length > 0) {
        const conclusions = failed.map((run) => textOf(run, "conclusion")).join("、");
        return { state: "failed", text: `${name} が ${conclusions}` };
      }
      if (isAbsent) return { state: "unfinished", text: `${name} が無い` };
      return isUnfinished
        ? { state: "unfinished", text: `${name} が終わっていない` }
        : { state: "passed", text: name };
    },
  );
  const state = (["failed", "unfinished"] as const).find((each) =>
    judged.some((check) => check.state === each),
  );
  return {
    checks: state ?? ("passed" as const),
    reasons: judged
      .filter((check) => check.state !== "passed")
      .map(({ text }) => reason("checks", `必須 check ${text}`)),
  };
};

export const readCompared = async (github: GitHubRepository, head: string) => {
  const compared = await github("GET", `/compare/main...${head}?per_page=${FULL_PAGE}`);
  const commits = listOf(compared, "commits");
  const files = listOf(compared, "files");
  const unread = [
    ...(commits.length === fieldOf(compared, "total_commits") ? [] : ["commit"]),
    ...(files.length < COMPARED_FILES_LIMIT ? [] : ["変わる file"]),
  ].map((each) => `${each} をすべては読めない`);
  return { compared, commits, files, unread };
};

const readChange = async (
  github: GitHubRepository,
  pull: unknown,
  head: string,
): Promise<ReadonlyArray<Reason>> => {
  const beyondDevDependencies = async (path: string, ref: string) => {
    const manifest: unknown = JSON.parse(await fileAt(github, path, ref));
    ensure(typeof manifest === "object", `${path} が object でない`);
    return { ...manifest, devDependencies: undefined };
  };

  const { compared, commits, files, unread } = await readCompared(github, head);
  ensure(commits.length > 0, "commit をすべては読めない");
  ensure(unread.length === 0, unread.join("、"));
  const base = textOf(fieldOf(compared, "merge_base_commit"), "sha");
  const main = textOf(fieldOf(compared, "base_commit"), "sha");
  const changedFiles = files.map((file) => ({
    path: textOf(file, "filename"),
    isExpected:
      fieldOf(file, "status") === "modified" && isDependencyFile(textOf(file, "filename")),
  }));

  const [baseLock, headLock, mainLock, manifestReasons] = await Promise.all([
    fileAt(github, LOCKFILE, base),
    fileAt(github, LOCKFILE, head),
    fileAt(github, LOCKFILE, main),
    Promise.all(
      changedFiles
        .filter(({ path, isExpected }) => isExpected && path !== LOCKFILE)
        .map(async ({ path }) =>
          isDeepStrictEqual(
            await beyondDevDependencies(path, base),
            await beyondDevDependencies(path, head),
          )
            ? []
            : [reason("files", `${path} の devDependencies の外が変わる`)],
        ),
    ),
  ]);
  return [
    ...authorReasons(pull, commits),
    ...labelReasons(pull),
    ...changedFiles
      .filter(({ isExpected }) => !isExpected)
      .map(({ path }) => reason("files", `${path} が変わる`)),
    ...manifestReasons.flat(),
    ...(mainLock === baseLock
      ? []
      : [
          reason("stale", `main の ${LOCKFILE} が分岐の後に変わり、merge した結果を確かめられない`),
        ]),
    ...lockReasons(lockfileOf(baseLock), lockfileOf(headLock)),
  ];
};

export const gateOf = async (github: GitHubRepository, number: string): Promise<Gate> => {
  try {
    const pull = await github("GET", `/pulls/${number}`);
    ensure(
      fieldOf(pull, "state") === "open" && fieldOf(fieldOf(pull, "base"), "ref") === "main",
      "main へ向けた open の PR でない",
    );
    const head = textOf(fieldOf(pull, "head"), "sha");
    const [{ checks, reasons }, changeReasons] = await Promise.all([
      readChecks(github, head).catch((error: unknown) => ({
        checks: "unreadable" as const,
        reasons: [unreadable(error)],
      })),
      readChange(github, pull, head).catch((error: unknown) => [unreadable(error)]),
    ]);
    const [first, ...rest] = [...reasons, ...changeReasons];
    return first === undefined
      ? { kind: "candidate", head }
      : { kind: "human", checks, reasons: [first, ...rest] };
  } catch (error) {
    return { kind: "human", checks: "unreadable", reasons: [unreadable(error)] };
  }
};

if (import.meta.main) {
  console.log(JSON.stringify(await gateOf(githubRepository(), argv[2] ?? "")));
}
