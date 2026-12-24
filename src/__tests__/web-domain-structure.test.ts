import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { Schema } from "effect";
import { decodeJson, effectTsgo, TYPECHECK_TIMEOUT_MS } from "./config-invariant-helpers";
import { REPO_ROOT, repoFiles } from "./source-scan";
import {
  analyzeWebStructure,
  extractModuleSpecifiers,
  readActualWebSources,
} from "./web-domain-structure-helpers";

describe("extractModuleSpecifiers", () => {
  test("全 static import 形式と literal dynamic import を抽出する", async () => {
    const source = `
      import "./side-effect";
      import type { A } from "./types";
      import {
        value,
      } from "./multiline";
      export { other } from "./re-export";
      export type { B } from "./type-re-export";
      const lazy = import("./dynamic");
      const ignored = import(variable);
    `;

    expect(await extractModuleSpecifiers(source, "fixture.ts")).toEqual([
      "./side-effect",
      "./types",
      "./multiline",
      "./re-export",
      "./type-re-export",
      "./dynamic",
    ]);
  });
});

describe("analyzeWebStructure fixtures", () => {
  test("@core specifier を shadow する web file を拒否する", async () => {
    const result = await analyzeWebStructure({
      "web/src/company/OrgCodeField.tsx":
        'import { orgCodeLabelJa } from "@core/company/org-code";',
      "web/src/company/org-code.ts": 'export const orgCodeLabelJa = () => "";',
    });

    expect(result.violations).toContain(
      "@core specifier shadowed by web file: company/OrgCodeField.tsx -> company/org-code.ts",
    );
  });

  test.each([
    ["web/src/pages/Legacy.tsx", "legacy root pages directory: pages/Legacy.tsx"],
    ["web/src/auth/lib/helper.ts", "forbidden technical directory: auth/lib/helper.ts"],
    ["web/src/mfa/components/View.tsx", "forbidden technical directory: mfa/components/View.tsx"],
  ])("%s を拒否する", async (path, violation) => {
    expect((await analyzeWebStructure({ [path]: "export {};" })).violations).toContain(violation);
  });
});

describe("actual web/src structure", () => {
  test("target roots を持ち違反がない", async () => {
    const result = await analyzeWebStructure(readActualWebSources(), { enforceTargetTree: true });

    expect(result.fileCount).toBeGreaterThan(0);
    expect(result.roots).toEqual([
      "account",
      "app",
      "auth",
      "company",
      "invitation",
      "membership",
      "mfa",
      "passkey",
      "shared",
    ]);
    expect(result.violations).toEqual([]);
  });
});

test("web/src/main.ts は、/auth と /account を、それぞれの entry から起動する", () => {
  const entryByRuntime = Object.fromEntries(
    [...read("web/src/main.ts").matchAll(/(\w+): \(\) => import\("([^"]+)"\)/g)].map(
      ([, runtime, entry]) => [runtime, entry],
    ),
  );
  expect(entryByRuntime).toEqual({
    Auth: "./app/auth/entry",
    Account: "./app/account/entry",
  });
});

const read = (path: string) => readFileSync(join(REPO_ROOT, path), "utf8");

const isEffectUiPage = (source: string) => /\bHtml\.component\(/.test(source);

const pageCandidates = () =>
  repoFiles(":(glob)web/src/*/pages/**/*.ts", ":(glob)web/non-production/*.ts");

const pages = () => pageCandidates().filter((path) => isEffectUiPage(read(path)));

const pagesOfDomains = () => pages().filter((path) => path.startsWith("web/src/"));

const testsOf = (page: string) => {
  const name = basename(page, ".ts");
  const testsDirectory = page.includes("/pages/")
    ? dirname(page.replace("/pages/", "/__tests__/"))
    : join(dirname(page), "__tests__");
  return {
    story: join(testsDirectory, `${name}.story.test.ts`),
    scene: join(testsDirectory, `${name}.scene.test.ts`),
  };
};

const testNamesIn = (path: string): string[] =>
  [...read(path).matchAll(/\btest(?:\.each\([\s\S]*?\))?\(\s*["'`]([^"'`]+)["'`]/g)].map(
    ([, name]) => name ?? "",
  );

describe("effect/ui の page", () => {
  test("page ごとに、同じ domain の __tests__ に Story テストと Scene テストがある", () => {
    const found = pages();
    expect(found.length).toBeGreaterThanOrEqual(12);
    const tests = found.flatMap((page) => Object.values(testsOf(page)));
    expect(repoFiles(...tests).sort()).toEqual([...tests].sort());
  });

  test.each(
    pagesOfDomains(),
  )("%s の Story テストは、二重の操作と古い応答の test を持つ", (page) => {
    const names = testNamesIn(testsOf(page).story);
    expect(names.some((name) => name.includes("二重"))).toBe(true);
    expect(names.some((name) => name.includes("古い"))).toBe(true);
  });
});

const probeDirectories: string[] = [];

const runBuild = (command: string, args: readonly string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: TYPECHECK_TIMEOUT_MS });
  if (result.error !== undefined) {
    throw result.error;
  }
  return { exitCode: result.status, output: `${result.stdout}${result.stderr}` };
};

afterAll(() => {
  for (const directory of probeDirectories) rmSync(directory, { recursive: true, force: true });
});

const DomainProject = Schema.Struct({
  references: Schema.Array(Schema.Struct({ path: Schema.String })),
});

const typecheckInDomainProject = (project: string, importedFile: string) => {
  const directory = mkdtempSync(join(tmpdir(), "web-domain-boundary-"));
  probeDirectories.push(directory);
  symlinkSync(join(REPO_ROOT, "node_modules"), join(directory, "node_modules"));
  mkdirSync(join(directory, "out"));
  const fixture = join(directory, "fixture.ts");
  writeFileSync(
    fixture,
    `import * as imported from "${join(REPO_ROOT, importedFile)}";\nexport { imported };\n`,
  );
  const projectFile = join(REPO_ROOT, "web/domain-projects", `${project}.json`);
  const { references } = decodeJson(DomainProject, readFileSync(projectFile, "utf8"));
  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      extends: projectFile,
      compilerOptions: {
        rootDir: "/",
        outDir: join(directory, "out"),
        tsBuildInfoFile: join(directory, "out/fixture.tsbuildinfo"),
      },
      include: [fixture],
      references: references.map(({ path }) => ({
        path: join(REPO_ROOT, "web/domain-projects", path),
      })),
    }),
  );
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
    {
      name: "invitation から mfa の file を import すると、TS6307 で落ちる",
      project: "invitation",
      importedFile: "web/src/mfa/mfa-code",
    },
    {
      name: "company の直下から account の page を import すると、TS6307 で落ちる",
      project: "company",
      importedFile: "web/src/account/pages/Profile",
    },
    {
      name: "shared から auth の file を import すると、TS6307 で落ちる",
      project: "shared",
      importedFile: "web/src/auth/sign-in-client",
    },
    {
      name: "auth から account の file を import して domain が循環すると、TS6307 で落ちる",
      project: "auth",
      importedFile: "web/src/account/current-company",
    },
    {
      name: "/account の application から /auth の route を import すると、TS6307 で落ちる (Router で移ると、document を読み直さずに「見つからない」画面を描く)",
      project: "app.account",
      importedFile: "web/src/app/auth/route",
    },
    {
      name: "/auth の application から /account の route を import すると、TS6307 で落ちる",
      project: "app.auth",
      importedFile: "web/src/app/account/route",
    },
  ])("$name", ({ project, importedFile }) => {
    const result = typecheckInDomainProject(project, importedFile);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("TS6307");
  });
});

const TYPECHECK_WEB_DOMAIN_PROJECTS_SCRIPT = join(
  REPO_ROOT,
  "scripts/typecheck-web-domain-projects.sh",
);

const buildAfterUnlistingImportedFile = (
  build: (project: string) => ReturnType<typeof runBuild>,
) => {
  const directory = mkdtempSync(join(tmpdir(), "web-domain-cache-"));
  probeDirectories.push(directory);
  mkdirSync(join(directory, "upstream"));
  mkdirSync(join(directory, "downstream"));
  writeFileSync(join(directory, "upstream/listed.ts"), "export const listed = 1;\n");
  writeFileSync(join(directory, "upstream/unlisted.ts"), "export const unlisted = 2;\n");
  writeFileSync(
    join(directory, "downstream/use.ts"),
    'import { unlisted } from "../upstream/unlisted";\nexport const used = unlisted;\n',
  );
  const compilerOptions = {
    composite: true,
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
  };
  const writeUpstream = (files: readonly string[]) =>
    writeFileSync(join(directory, "upstream.json"), JSON.stringify({ compilerOptions, files }));
  const downstreamProject = join(directory, "downstream.json");
  writeFileSync(
    downstreamProject,
    JSON.stringify({
      compilerOptions,
      files: ["downstream/use.ts"],
      references: [{ path: "./upstream.json" }],
    }),
  );
  writeUpstream(["upstream/listed.ts", "upstream/unlisted.ts"]);
  const first = build(downstreamProject);
  writeUpstream(["upstream/listed.ts"]);
  const second = build(downstreamProject);
  return { first, second };
};

describe("web の domain project の型検査は、出力の cache に左右されない", () => {
  test("tsc -b は、出力の cache が残っていると、参照先の project の files から外した file を下流が import しても TS6307 にしない", () => {
    const { first, second } = buildAfterUnlistingImportedFile((project) =>
      runBuild(effectTsgo(), ["-b", project]),
    );

    expect(first).toEqual({ exitCode: 0, output: "" });
    expect(second).toEqual({ exitCode: 0, output: "" });
  });

  test("web の domain project の型検査は、出力の cache が残っていても、参照先の project の files から外した file を下流が import すると TS6307 で落ちる", () => {
    const { first, second } = buildAfterUnlistingImportedFile((project) =>
      runBuild("bash", [TYPECHECK_WEB_DOMAIN_PROJECTS_SCRIPT, effectTsgo(), project]),
    );

    expect(first).toEqual({ exitCode: 0, output: "" });
    expect(second.exitCode).not.toBe(0);
    expect(second.output).toContain("TS6307");
  });
});
