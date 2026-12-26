import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { CHECKS } from "../../scripts/checks";
import {
  decodeJson,
  diagnosticsOf,
  effectTsgo,
  tempDirs,
  TYPECHECK_TIMEOUT_MS,
  writeFiles,
} from "./config-invariant-helpers";
import { REPO_ROOT } from "./source-scan";

const newDir = tempDirs();
const probeDirectory = () => newDir("web-domain-probe-");

const runBuild = (command: string, args: readonly string[], cwd = REPO_ROOT) => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: TYPECHECK_TIMEOUT_MS });
  if (result.error !== undefined) {
    throw result.error;
  }
  return { exitCode: result.status, output: `${result.stdout}${result.stderr}` };
};

const DomainProject = Schema.Struct({
  references: Schema.Array(Schema.Struct({ path: Schema.String })),
});

const BOUNDARY_PROBES = [
  {
    project: "invitation",
    importedFile: "web/src/shared/failure-message",
    codes: [],
    boundary: "参照している domain の file",
  },
  {
    project: "invitation",
    importedFile: "web/src/mfa/mfa-code",
    codes: ["TS6307"],
    boundary: "invitation から mfa の file",
  },
  {
    project: "company",
    importedFile: "web/src/account/pages/Profile",
    codes: ["TS6307"],
    boundary: "company の直下から account の page",
  },
  {
    project: "shared",
    importedFile: "web/src/auth/sign-in-client",
    codes: ["TS6307"],
    boundary: "shared から auth の file",
  },
  {
    project: "auth",
    importedFile: "web/src/account/current-company",
    codes: ["TS6307"],
    boundary: "auth から account の file (domain の循環)",
  },
  {
    project: "app.account",
    importedFile: "web/src/app/auth/route",
    codes: ["TS6307"],
    boundary: "/account の application から /auth の route",
  },
  {
    project: "app.auth",
    importedFile: "web/src/app/account/route",
    codes: ["TS6307"],
    boundary: "/auth の application から /account の route",
  },
].map((probe, index) => ({ ...probe, fixture: `probe-${index}/fixture.ts` }));

const typecheckBoundaryProbes = () => {
  const directory = probeDirectory();
  symlinkSync(join(REPO_ROOT, "node_modules"), join(directory, "node_modules"));
  const projects = join(REPO_ROOT, "web/domain-projects");
  for (const [index, { project, importedFile, fixture }] of BOUNDARY_PROBES.entries()) {
    const projectFile = join(projects, `${project}.json`);
    const { references } = decodeJson(DomainProject, readFileSync(projectFile, "utf8"));
    writeFiles(directory, {
      [fixture]: `import * as imported from "${join(REPO_ROOT, importedFile)}";\nexport { imported };\n`,
      [`probe-${index}/tsconfig.json`]: JSON.stringify({
        extends: projectFile,
        compilerOptions: {
          rootDir: "/",
          outDir: "out",
          tsBuildInfoFile: "out/fixture.tsbuildinfo",
        },
        include: ["fixture.ts"],
        references: references.map(({ path }) => ({ path: join(projects, path) })),
      }),
    });
  }
  writeFiles(directory, {
    "tsconfig.json": JSON.stringify({
      files: [],
      references: BOUNDARY_PROBES.map((_, index) => ({ path: `./probe-${index}` })),
    }),
  });
  const { output } = runBuild(effectTsgo(), ["-b", "--pretty", "false"], directory);
  const lines = output.split("\n").filter((line) => line !== "");
  const unattributed = lines.filter(
    (line) => !BOUNDARY_PROBES.some((_, index) => line.includes(`/probe-${index}/`)),
  );
  if (unattributed.length > 0) {
    throw new Error(`どの probe の物でもない出力がある:\n${output}`);
  }
  return new Map(
    BOUNDARY_PROBES.map(({ fixture }, index) => {
      const ofProbe = lines.filter((line) => line.includes(`/probe-${index}/`)).join("\n");
      return [fixture, [...new Set(diagnosticsOf(ofProbe).map(({ code }) => code))]];
    }),
  );
};

let probed: ReturnType<typeof typecheckBoundaryProbes> | undefined;

describe("web の domain の境界は、project references の型で守る (ADR-0025)", () => {
  test.each(BOUNDARY_PROBES)(
    "$project の project から $importedFile を import した時の診断は $codes ($boundary)",
    ({ fixture, codes }) => {
      expect((probed ??= typecheckBoundaryProbes()).get(fixture)).toEqual(codes);
    },
    TYPECHECK_TIMEOUT_MS,
  );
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

  test("tsc -b --force は、出力の cache が残っていても TS6307 で落とす", () => {
    const { first, second } = buildAfterUnlistingImportedFile((project) =>
      runBuild(effectTsgo(), ["-b", project, "--force"]),
    );

    expect(first).toEqual({ exitCode: 0, output: "" });
    expect(second.exitCode).not.toBe(0);
    expect(second.output).toContain("TS6307");
  });

  test("検査の表の types は domain の project を含む全体を --force で build し、--noCheck を付けない (--noCheck は TS6307 も出さなくなる)", () => {
    expect(CHECKS.types.command).toContain("tsc -b tsconfig.check.json --force");
    expect(CHECKS.types.command).not.toContain("--noCheck");
  });
});
