import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { Schema } from "effect";
import { writeWebDomainProjects } from "../../scripts/web-domain-projects";
import {
  decodeJsonc,
  effectTsgo,
  readOxlintConfig,
  TYPECHECK_TIMEOUT_MS,
  UnknownRecord,
} from "./config-invariant-helpers";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

const domainProjects = writeWebDomainProjects();

const Tsconfig = Schema.Struct({
  extends: Schema.optionalKey(Schema.String),
  compilerOptions: Schema.optionalKey(UnknownRecord),
});

const readTsconfig = (path: string) => decodeJsonc(Tsconfig, readRepoFile(path));

describe("web の tsconfig の設定", () => {
  test("@core/* は ./src/* を先に、../src/* を後に置く (tsc は tsconfig の位置を基準に 2 つ目で、bun test は repo root を基準に 1 つ目で repo の src/ に当たる。../src/* を先に置くと、bun が兄弟 repo の src/ に解決し得る)", () => {
    expect(readTsconfig("web/tsconfig.json").compilerOptions).toMatchObject({
      paths: { "@core/*": ["./src/*", "../src/*"] },
    });
  });

  test("JSX を有効にしない (画面は effect/ui の view で書くので、JSX は型エラーになる)", () => {
    expect(readTsconfig("web/tsconfig.json").compilerOptions?.["jsx"]).toBeNull();
  });

  test("exactOptionalPropertyTypes は web/tsconfig.json で有効にし、domain の project はどれも base.json を通して受け継ぎ、上書きしない (flag を消しても型検査は緩むだけで落ちないので、ここで止める)", () => {
    expect(readTsconfig("web/tsconfig.json").compilerOptions?.["exactOptionalPropertyTypes"]).toBe(
      true,
    );
    const projects = readdirSync(join(REPO_ROOT, "web/domain-projects")).filter(
      (name) => name !== "index.json",
    );
    expect(projects.length).toBeGreaterThan(1);
    for (const name of projects) {
      const { extends: base, compilerOptions = {} } = readTsconfig(`web/domain-projects/${name}`);
      expect({ name, base }).toEqual({
        name,
        base: name === "base.json" ? "../tsconfig.json" : "./base.json",
      });
      expect(Object.keys(compilerOptions)).not.toContain("exactOptionalPropertyTypes");
    }
  });
});

const filesOf = async (project: string) => {
  const listed = Bun.spawn([effectTsgo(), "--listFilesOnly", "-p", project], {
    cwd: REPO_ROOT,
    stdout: "pipe",
  });
  return (await new Response(listed.stdout).text())
    .split("\n")
    .filter((file) => file !== "")
    .map((file) => relative(REPO_ROOT, file));
};

const filesOutside = async (sources: readonly string[], projects: readonly string[]) => {
  const covered = new Set((await Promise.all(projects.map(filesOf))).flat());
  return sources.filter((file) => !covered.has(file));
};

test(
  "lint が見る TS の file は、どれも tsconfig のどれかに入る (入らない file は型が解決できず、型を使う lint が中身と関係なく止める)",
  async () => {
    const ignored = (readOxlintConfig().ignorePatterns ?? []).map((glob) => new Bun.Glob(glob));
    const sources = repoFiles().filter(
      (file) => /\.(ts|tsx|mts)$/.test(file) && !ignored.some((glob) => glob.match(file)),
    );
    expect(sources.length).toBeGreaterThan(500);
    expect(await filesOutside(sources, repoFiles(":(glob)**/tsconfig.json"))).toEqual([]);
  },
  TYPECHECK_TIMEOUT_MS,
);

test(
  "web/src の TS の file は、2 つの application を起こす main.ts のほかは、どれも domain の project に入る (入らない file は、domain の境界の検査を受けない)",
  async () => {
    const sources = repoFiles(":(glob)web/src/**/*.ts", ":(glob)web/src/**/*.tsx");
    expect(sources.length).toBeGreaterThan(100);
    expect(await filesOutside(sources, domainProjects)).toEqual(["web/src/main.ts"]);
  },
  TYPECHECK_TIMEOUT_MS,
);
