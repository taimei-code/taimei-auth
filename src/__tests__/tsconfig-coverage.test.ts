import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { relative } from "node:path";
import {
  effectTsgo,
  readOxlintConfig,
  REPO_ROOT,
  TYPECHECK_TIMEOUT_MS,
} from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";

const tsconfigProjects = () =>
  repoFiles(":(glob)**/tsconfig.json", ":(exclude)repos/**", ":(exclude)web/domain-projects/**");

const filesOf = (project: string) =>
  spawnSync(effectTsgo(), ["--listFilesOnly", "-p", project], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  })
    .stdout.split("\n")
    .filter((file) => file !== "")
    .map((file) => relative(REPO_ROOT, file));

const filesOutsideEveryProject = (sources: readonly string[], projectFiles: ReadonlySet<string>) =>
  sources.filter((file) => !projectFiles.has(file));

describe("repo の TS の file は、どれもいずれかの tsconfig に入る", () => {
  test(
    "tsconfig に入らない file は型が解決できず、型を使う lint (no-unsafe-*) が中身と関係なく止めるので、lint が見る TS の file はどれも tsconfig のどれかに入る",
    () => {
      const ignored = (readOxlintConfig().ignorePatterns ?? []).map((glob) => new Bun.Glob(glob));
      const sources = repoFiles().filter(
        (file) => /\.(ts|tsx|mts)$/.test(file) && !ignored.some((glob) => glob.match(file)),
      );
      const projectFiles = new Set(tsconfigProjects().flatMap(filesOf));
      expect(sources.length).toBeGreaterThan(500);
      expect(filesOutsideEveryProject(sources, projectFiles)).toEqual([]);
    },
    TYPECHECK_TIMEOUT_MS,
  );

  test("どの tsconfig にも入らない file は、入らない file として報告される", () => {
    expect(filesOutsideEveryProject(["a.ts", "b.ts"], new Set(["a.ts"]))).toEqual(["b.ts"]);
  });
});
