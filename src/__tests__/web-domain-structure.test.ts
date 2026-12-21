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
  dynamicImportTargetsUnderKey,
  extractModuleSpecifiers,
  foldkitImportsReachableFrom,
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

describe("/auth の application の起動から届く file", () => {
  const MAIN = "web/src/main.ts";
  const AUTH_ENTRY = "web/src/app/auth/entry.ts";

  test("main.ts の Auth の key は、effect/ui の entry だけを import する", async () => {
    expect(await dynamicImportTargetsUnderKey(readActualWebSources(), MAIN, "Auth")).toEqual([
      AUTH_ENTRY,
    ]);
  });

  test("main.ts の Auth の key から届く file は、Foldkit を import しない", async () => {
    const sources = readActualWebSources();
    const entries = await dynamicImportTargetsUnderKey(sources, MAIN, "Auth");

    expect(entries.length).toBeGreaterThan(0);
    expect(
      (
        await Promise.all(entries.map((entry) => foldkitImportsReachableFrom(sources, entry)))
      ).flat(),
    ).toEqual([]);
  });

  test("同じ key の下の import は、すべて返す", async () => {
    expect(
      await dynamicImportTargetsUnderKey(
        {
          "web/src/main.ts":
            'const start = { Auth: () => Promise.all([import("./app/auth/entry"), import("./app/account/entry")]) };',
          "web/src/app/auth/entry.ts": "export {};",
          "web/src/app/account/entry.ts": "export {};",
        },
        "web/src/main.ts",
        "Auth",
      ),
    ).toEqual(["web/src/app/auth/entry.ts", "web/src/app/account/entry.ts"]);
  });

  test("file に解けない相対の import は、辿れないので違反として返す", async () => {
    expect(
      await foldkitImportsReachableFrom(
        { "web/src/app/auth/entry.ts": 'import "./adapter.js";' },
        "web/src/app/auth/entry.ts",
      ),
    ).toEqual(["app/auth/entry.ts -> ./adapter.js (unresolved)"]);
  });

  test("2 段先の file が foldkit を import していても、import の連なりを添えて返す", async () => {
    expect(
      await foldkitImportsReachableFrom(
        {
          "web/src/app/auth/entry.ts": 'import "../../shared/a";',
          "web/src/shared/a.ts": 'import "./b";',
          "web/src/shared/b.ts": 'import { Runtime } from "foldkit";',
        },
        "web/src/app/auth/entry.ts",
      ),
    ).toEqual(["app/auth/entry.ts -> shared/a.ts -> shared/b.ts -> foldkit"]);
  });

  test.each(["foldkit/html", "@foldkit/ui"])("%s の import も違反として返す", async (specifier) => {
    expect(
      await foldkitImportsReachableFrom(
        {
          "web/src/app/auth/entry.ts": `import "${specifier}";`,
        },
        "web/src/app/auth/entry.ts",
      ),
    ).toEqual([`app/auth/entry.ts -> ${specifier}`]);
  });

  test("foldkit の directory の file へ届く import は、違反として返す", async () => {
    expect(
      await foldkitImportsReachableFrom(
        {
          "web/src/app/auth/entry.ts": 'import "./foldkit/entry";',
          "web/src/app/auth/foldkit/entry.ts": "export {};",
        },
        "web/src/app/auth/entry.ts",
      ),
    ).toEqual(["app/auth/entry.ts -> app/auth/foldkit/entry.ts (foldkit directory)"]);
  });

  test("@core の import と foldkit を含まない file の連なりは、違反にしない", async () => {
    expect(
      await foldkitImportsReachableFrom(
        {
          "web/src/app/auth/entry.ts": 'import "@core/foldkit-free"; import "../../shared/a";',
          "web/src/shared/a.ts": 'import { Effect } from "effect";',
        },
        "web/src/app/auth/entry.ts",
      ),
    ).toEqual([]);
  });
});

const read = (path: string) => readFileSync(join(REPO_ROOT, path), "utf8");

const isFoldkitPage = (source: string) =>
  /from\s+["']foldkit(\/[^"']*)?["']/.test(source) && /export const update\b/.test(source);

const isEffectUiPage = (source: string) => /\bHtml\.component\(/.test(source);

const pageCandidates = () =>
  repoFiles(":(glob)web/src/*/pages/**/*.ts", ":(glob)web/non-production/*.ts");

const foldkitPages = () => pageCandidates().filter((path) => isFoldkitPage(read(path)));

const effectUiPagesOfDomains = () =>
  pageCandidates().filter((path) => path.startsWith("web/src/") && isEffectUiPage(read(path)));

const pages = () =>
  pageCandidates().filter((path) => {
    const source = read(path);
    return isFoldkitPage(source) || isEffectUiPage(source);
  });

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

const PAGES_WITH_THEIR_OWN_RACE_TESTS = [
  "web/src/account/pages/foldkit/Security.ts",
  "web/src/company/pages/foldkit/Companies.ts",
  "web/src/company/pages/foldkit/CompanySettings.ts",
  "web/src/membership/pages/foldkit/Members.ts",
];

const DOMAINS_SHARING_RACE_TESTS = [["account"]];

const namesOfStoryTests = (pages: readonly string[]) =>
  pages.map((page) => testsOf(page).story).flatMap(testNamesIn);

describe("Foldkit と effect/ui の page", () => {
  test("page ごとに、同じ domain の __tests__ に Story テストと Scene テストがある", () => {
    const found = pages();
    expect(found.length).toBeGreaterThanOrEqual(12);
    const tests = found.flatMap((page) => Object.values(testsOf(page)));
    expect(repoFiles(...tests).sort()).toEqual([...tests].sort());
  });
});

describe("effect/ui の page", () => {
  test("domain の effect/ui の page が 1 つ以上ある", () => {
    expect(effectUiPagesOfDomains().length).toBeGreaterThan(0);
  });

  test.each(
    effectUiPagesOfDomains(),
  )("%s の Story テストは、二重の操作と古い応答の test を持つ", (page) => {
    const names = namesOfStoryTests([page]);
    expect(names.some((name) => name.includes("二重"))).toBe(true);
    expect(names.some((name) => name.includes("古い"))).toBe(true);
  });
});

describe("Foldkit の page", () => {
  test("page は Model・Message・init・update・view を直接 export する", () => {
    const missing = foldkitPages().flatMap((page) =>
      ["Model", "Message", "init", "update", "view"]
        .filter((name) => !new RegExp(String.raw`export const ${name}\b`).test(read(page)))
        .map((name) => `${page}: ${name}`),
    );
    expect(missing).toEqual([]);
  });

  test.each(
    PAGES_WITH_THEIR_OWN_RACE_TESTS,
  )("%s の Story テストは、二重の操作と古い応答の test を持つ", (page) => {
    const names = namesOfStoryTests([page]);
    expect(names.some((name) => name.includes("二重"))).toBe(true);
    expect(names.some((name) => name.includes("古い"))).toBe(true);
  });

  test.each(
    DOMAINS_SHARING_RACE_TESTS,
  )("%j の page の Story テストは、二重の操作と古い応答の test を持つ", (...domains) => {
    const pages = foldkitPages().filter((page) =>
      domains.some((domain) => page.startsWith(`web/src/${domain}/pages/`)),
    );
    expect(pages.length).toBeGreaterThan(0);
    const names = namesOfStoryTests(pages);
    expect(names.some((name) => name.includes("二重"))).toBe(true);
    expect(names.some((name) => name.includes("古い"))).toBe(true);
  });

  test("shared/foldkit/ui の部品は、@foldkit/ui を import して button・input・label の要素を描く", () => {
    const drawn = repoFiles(":(glob)web/src/shared/foldkit/ui/*.ts")
      .map(read)
      .filter((source) => /from\s+["']@foldkit\/ui["']/.test(source))
      .join("\n");
    expect(drawn).toMatch(/\bh\.button\(/);
    expect(drawn).toMatch(/\bh\.input\(/);
    expect(drawn).toMatch(/\bh\.label\(/);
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
      importedFile: "web/src/account/pages/foldkit/Profile",
    },
    {
      name: "shared から auth の file を import すると、TS6307 で落ちる",
      project: "shared",
      importedFile: "web/src/auth/sign-in-client",
    },
    {
      name: "auth から account の file を import して domain が循環すると、TS6307 で落ちる",
      project: "auth",
      importedFile: "web/src/account/foldkit/current-company",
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
