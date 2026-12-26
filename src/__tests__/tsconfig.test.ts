import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { Schema } from "effect";
import { writeWebDomainProjects } from "../../scripts/web-domain-projects";
import {
  decodeJsonc,
  diagnosticsOf,
  readOxlintConfig,
  showConfig,
  TYPECHECK_TIMEOUT_MS,
  typecheckProject,
  typecheckSources,
  UnknownRecord,
} from "./config-invariant-helpers";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

const domainProjects = writeWebDomainProjects().map((path) => relative(REPO_ROOT, path));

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

const EFFECT_UI_USE_SOURCE = [
  'import { Route } from "effect/ui";',
  'import { BrowserHost } from "effect/ui/html";',
  'import { HtmlScene } from "effect/ui/html/testing";',
  'import { Dialog } from "effect/ui/kit";',
  'import { Story } from "effect/ui/testing";',
  "export const uses = [Route.make, BrowserHost.mount, Dialog, Story.make, HtmlScene.make];",
].join("\n");

const EFFECT_UI_FILES = [
  "web/src/probe.ts",
  "web/non-production/probe.ts",
  "web/src/probe/__tests__/probe.test.ts",
  "src/probe.ts",
  "infra/probe.ts",
];

test(
  "effect/ui の experimental API の警告 (TS377135) は web の file では出ず、src と infra では出る (override の include は web/** だと file に当たらず黙って効かないので、web/**/* で書く)",
  () => {
    const { exitCode, output } = typecheckProject({
      prefix: "web-effect-ui-allowed-",
      files: Object.fromEntries(EFFECT_UI_FILES.map((name) => [name, EFFECT_UI_USE_SOURCE])),
      tsconfig: {
        compilerOptions: {
          strict: true,
          target: "ES2023",
          module: "esnext",
          moduleResolution: "bundler",
          skipLibCheck: true,
          noEmit: true,
          types: [],
          lib: ["ES2023", "DOM", "DOM.Iterable"],
          plugins: readTsconfig("tsconfig.json").compilerOptions?.["plugins"],
        },
        include: ["web/**/*.ts", "src/**/*.ts", "infra/**/*.ts"],
      },
    });
    const warned = diagnosticsOf(output)
      .filter(({ code }) => code === "TS377135")
      .flatMap(({ location }) => (location === undefined ? [] : [location.file]));
    expect([...new Set(warned)].toSorted()).toEqual(["infra/probe.ts", "src/probe.ts"]);
    expect(exitCode).not.toBe(0);
  },
  TYPECHECK_TIMEOUT_MS,
);

const toneLabelTaking = (parameterType: string) => `
import { Schema } from "effect";

export const Tone = Schema.Literals(["Success", "Error"]);
export type Tone = typeof Tone.Type;

export const toneLabel = (tone: ${parameterType}): string => tone;
`;

test(
  "型の名前で書ける所を typeof の Type で書くと、test の file でも unnecessaryTypeofType (TS377090) で型検査が落ち、型の名前で書いた file では何も出ない",
  () => {
    const codes = typecheckSources("effect-language-service-suggestions-", {
      "tone.ts": toneLabelTaking("typeof Tone.Type"),
      "tone.test.ts": toneLabelTaking("typeof Tone.Type"),
      "named.ts": toneLabelTaking("Tone"),
    });
    expect(Object.fromEntries(codes)).toEqual({
      "tone.ts": ["TS377090"],
      "tone.test.ts": ["TS377090"],
      "named.ts": [],
    });
  },
  TYPECHECK_TIMEOUT_MS,
);

const BUILT_WITH_ITS_OUTPUT = "packages/auth-client-non-production/tsconfig.json";
const typecheckedProjects = repoFiles(":(glob)**/tsconfig.json").filter(
  (path) => path !== BUILT_WITH_ITS_OUTPUT,
);

const Solution = Schema.Struct({
  references: Schema.Array(Schema.Struct({ path: Schema.String })),
});

test("tsconfig.check.json は、build:packages が検査する 1 つを除く全部の tsconfig.json と、web の domain の project の表を参照する (参照の無い project は typecheck が読まない)", () => {
  const { references } = decodeJsonc(Solution, readRepoFile("tsconfig.check.json"));
  expect(references.map(({ path }) => path.replace(/^\.\//, "")).toSorted()).toEqual(
    [...typecheckedProjects, "web/domain-projects/index.json"].toSorted(),
  );
});

test("tsconfig.check.json が参照する tsconfig.json は、どれも noEmit を持つ (web の domain の project は宣言を出すので、tsc -b の command には --noEmit を付けられない。無いと型検査が SDK の dist に試験の file を書く)", () => {
  expect(typecheckedProjects.filter((project) => !showConfig(project).noEmit)).toEqual([]);
});

const filesOutside = (sources: readonly string[], projects: readonly string[]) => {
  const covered = new Set(projects.flatMap((project) => showConfig(project).files));
  return sources.filter((file) => !covered.has(file));
};

test("lint が見る TS の file は、どれも tsconfig のどれかの include に入る (入らない file は型が解決できず、型を使う lint が中身と関係なく止める)", () => {
  const ignored = (readOxlintConfig().ignorePatterns ?? []).map((glob) => new Bun.Glob(glob));
  const sources = repoFiles().filter(
    (file) => /\.(ts|tsx|mts)$/.test(file) && !ignored.some((glob) => glob.match(file)),
  );
  expect(sources.length).toBeGreaterThan(500);
  expect(filesOutside(sources, repoFiles(":(glob)**/tsconfig.json"))).toEqual([]);
});

test("web/src の TS の file は、2 つの application を起こす main.ts のほかは、どれも domain の project に入る (入らない file は、domain の境界の検査を受けない)", () => {
  const sources = repoFiles(":(glob)web/src/**/*.ts", ":(glob)web/src/**/*.tsx");
  expect(sources.length).toBeGreaterThan(100);
  expect(filesOutside(sources, domainProjects)).toEqual(["web/src/main.ts"]);
});
