import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Schema } from "effect";
import { WEB_DOMAINS, writeWebDomainProjects } from "../../scripts/web-domain-projects";
import {
  decodeJson,
  effectTsgo,
  readPackageJson,
  tempDirs,
  TYPECHECK_TIMEOUT_MS,
  writeFiles,
} from "./config-invariant-helpers";
import {
  disallowedImportsReachableFrom,
  readRepoFile,
  REPO_ROOT,
  repoFiles,
  sourceFiles,
  valueImportsOf,
} from "./source-scan";

writeWebDomainProjects();

const webSrcFiles = repoFiles(":(glob)web/src/**").map((path) => path.slice("web/src/".length));

const PLACEMENT_RULES = [
  {
    name: "web/src は、責務を表さない lib と components という名前の dir を持たない",
    violates: (segments: readonly string[]) =>
      segments.includes("lib") || segments.includes("components"),
    rejected: ["auth/lib/helper.ts", "mfa/components/view.ts"],
  },
  {
    name: "web/src の pages の dir は、domain の直下にだけある",
    violates: (segments: readonly string[]) =>
      segments.includes("pages") &&
      !(segments.indexOf("pages") === 1 && Object.hasOwn(WEB_DOMAINS, segments[0] ?? "")),
    rejected: ["pages/Legacy.ts", "app/pages/Home.ts"],
  },
  {
    name: "web/src の dir は、再 export をまとめる index.ts を持たない",
    violates: (segments: readonly string[]) =>
      segments.length > 1 && /^index\.tsx?$/.test(segments.at(-1) ?? ""),
    rejected: ["auth/index.ts", "shared/ui/index.ts"],
  },
];

describe("web/src の tree の形", () => {
  test.each(PLACEMENT_RULES)("$name", ({ violates, rejected }) => {
    expect(rejected.filter((path) => !violates(path.split("/")))).toEqual([]);
    expect(webSrcFiles.filter((path) => violates(path.split("/")))).toEqual([]);
  });

  test("web/src の第 1 階層は、domain の表の domain と app と shared の dir と、起動の 3 file だけである", () => {
    expect([...new Set(webSrcFiles.map((path) => path.split("/")[0]))].toSorted()).toEqual(
      [
        ...Object.keys(WEB_DOMAINS),
        "app",
        "shared",
        "index.css",
        "main.ts",
        "vite-env.d.ts",
      ].toSorted(),
    );
  });

  test("domain の page は、どれも app の route が import する", () => {
    const imported = new Set(
      sourceFiles("web/src/app", { tests: "exclude" }).flatMap((file) =>
        valueImportsOf(file).map((specifier) => `${join(dirname(file), specifier)}.ts`),
      ),
    );
    const pages = repoFiles(":(glob)web/src/*/pages/**");
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter((page) => !imported.has(page))).toEqual([]);
  });

  test("web/src/main.ts は、/auth と /account を、それぞれの entry から起動する", () => {
    const entryByRuntime = Object.fromEntries(
      [...readRepoFile("web/src/main.ts").matchAll(/(\w+): \(\) => import\("([^"]+)"\)/g)].map(
        ([, runtime, entry]) => [runtime, entry],
      ),
    );
    expect(entryByRuntime).toEqual({ Auth: "./app/auth/entry", Account: "./app/account/entry" });
  });

  test("effect/ui の page は、隣の __tests__ に、page の名前で始まる test の file を持つ", () => {
    const pages = repoFiles(
      ":(glob)web/src/*/pages/**/*.ts",
      ":(glob)web/non-production/*.ts",
    ).filter((path) => /\bHtml\.component\(/.test(readRepoFile(path)));
    const testsOf = (page: string) => {
      const directory = page.includes("/pages/")
        ? dirname(page.replace("/pages/", "/__tests__/"))
        : join(dirname(page), "__tests__");
      const stem = join(directory, basename(page, ".ts"));
      return repoFiles(`:(glob)${stem}.test.ts`, `:(glob)${stem}.*.test.ts`);
    };
    expect(pages.length).toBeGreaterThanOrEqual(12);
    expect(pages.filter((page) => testsOf(page).length === 0)).toEqual([]);
  });
});

const coreModules = new Set(
  sourceFiles("web/src")
    .filter((file) => !file.endsWith(".d.ts"))
    .flatMap((file) =>
      [...readRepoFile(file).matchAll(/(?:from|import)\s*\(?\s*["']@core\/([^"']+)["']/g)].map(
        ([, module]) => module ?? "",
      ),
    ),
);

const BROWSER_SAFE_PACKAGES = new Set(["effect", "effect/http-api"]);

describe("web が @core で読む module", () => {
  test("同じ path の file を web/src に置かない (web の tsconfig と bun は、置くと src/ の代わりにそちらを読む)", () => {
    expect(coreModules.size).toBeGreaterThan(0);
    expect(
      [...coreModules].filter((module) =>
        webSrcFiles.some((path) => path === `${module}.ts` || path === `${module}.tsx`),
      ),
    ).toEqual([]);
  });

  test("相対 import を辿った先まで、実行時に読み込む外部の package は、browser で動き secret と I/O を持たない物だけである", () => {
    expect(
      disallowedImportsReachableFrom(
        [...coreModules].map((module) => `src/${module}.ts`),
        (specifier) => BROWSER_SAFE_PACKAGES.has(specifier),
      ),
    ).toEqual([]);
  });
});

const newDir = tempDirs();
const probeDirectory = () => newDir("web-domain-probe-");

const runBuild = (command: string, args: readonly string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: TYPECHECK_TIMEOUT_MS });
  if (result.error !== undefined) {
    throw result.error;
  }
  return { exitCode: result.status, output: `${result.stdout}${result.stderr}` };
};

const DomainProject = Schema.Struct({
  references: Schema.Array(Schema.Struct({ path: Schema.String })),
});

const typecheckInDomainProject = (project: string, importedFile: string) => {
  const directory = probeDirectory();
  symlinkSync(join(REPO_ROOT, "node_modules"), join(directory, "node_modules"));
  mkdirSync(join(directory, "out"));
  const fixture = join(directory, "fixture.ts");
  const projects = join(REPO_ROOT, "web/domain-projects");
  const projectFile = join(projects, `${project}.json`);
  const { references } = decodeJson(DomainProject, readFileSync(projectFile, "utf8"));
  writeFiles(directory, {
    "fixture.ts": `import * as imported from "${join(REPO_ROOT, importedFile)}";\nexport { imported };\n`,
    "tsconfig.json": JSON.stringify({
      extends: projectFile,
      compilerOptions: {
        rootDir: "/",
        outDir: join(directory, "out"),
        tsBuildInfoFile: join(directory, "out/fixture.tsbuildinfo"),
      },
      include: [fixture],
      references: references.map(({ path }) => ({ path: join(projects, path) })),
    }),
  });
  return runBuild(effectTsgo(), ["-b", join(directory, "tsconfig.json")]);
};

describe("web の domain の境界は、project references の型で守る (ADR-0025)", () => {
  test("参照している domain の file は import できる", () => {
    expect(typecheckInDomainProject("invitation", "web/src/shared/failure-message")).toEqual({
      exitCode: 0,
      output: "",
    });
  });

  test.each([
    ["invitation", "web/src/mfa/mfa-code", "invitation から mfa の file"],
    ["company", "web/src/account/pages/Profile", "company の直下から account の page"],
    ["shared", "web/src/auth/sign-in-client", "shared から auth の file"],
    ["auth", "web/src/account/current-company", "auth から account の file (domain の循環)"],
    ["app.account", "web/src/app/auth/route", "/account の application から /auth の route"],
    ["app.auth", "web/src/app/account/route", "/auth の application から /account の route"],
  ])("%s の project: %s を import すると TS6307 で落ちる (%s)", (project, importedFile) => {
    const result = typecheckInDomainProject(project, importedFile);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("TS6307");
  });
});

const buildAfterUnlistingImportedFile = (
  build: (project: string) => ReturnType<typeof runBuild>,
) => {
  const directory = probeDirectory();
  const compilerOptions = {
    composite: true,
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
  };
  const writeUpstream = (files: readonly string[]) =>
    writeFiles(directory, { "upstream.json": JSON.stringify({ compilerOptions, files }) });
  writeFiles(directory, {
    "upstream/listed.ts": "export const listed = 1;\n",
    "upstream/unlisted.ts": "export const unlisted = 2;\n",
    "downstream/use.ts":
      'import { unlisted } from "../upstream/unlisted";\nexport const used = unlisted;\n',
    "downstream.json": JSON.stringify({
      compilerOptions,
      files: ["downstream/use.ts"],
      references: [{ path: "./upstream.json" }],
    }),
  });
  const downstream = join(directory, "downstream.json");
  writeUpstream(["upstream/listed.ts", "upstream/unlisted.ts"]);
  const first = build(downstream);
  writeUpstream(["upstream/listed.ts"]);
  return { first, second: build(downstream) };
};

describe("web の domain project の型検査は、出力の cache に左右されない", () => {
  test("tsc -b は、出力の cache が残っていると、参照先の project の files から外した file を下流が import しても TS6307 にしない", () => {
    const { first, second } = buildAfterUnlistingImportedFile((project) =>
      runBuild(effectTsgo(), ["-b", project]),
    );

    expect(first).toEqual({ exitCode: 0, output: "" });
    expect(second).toEqual({ exitCode: 0, output: "" });
  });

  test("bun run typecheck が tsc -b に渡す flag は、出力の cache が残っていても TS6307 で落とす", () => {
    const [, flags = ""] =
      /effect-tsgo tsc -b tsconfig\.check\.json (.+)$/.exec(
        readPackageJson().scripts?.["typecheck"] ?? "",
      ) ?? [];
    const { first, second } = buildAfterUnlistingImportedFile((project) =>
      runBuild(effectTsgo(), ["-b", project, ...flags.split(" ")]),
    );

    expect(first).toEqual({ exitCode: 0, output: "" });
    expect(second.exitCode).not.toBe(0);
    expect(second.output).toContain("TS6307");
  });
});
