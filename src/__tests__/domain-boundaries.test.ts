import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { basename, join } from "node:path";
import { Schema } from "effect";
import { CHECKS } from "../../scripts/checks";
import { writeWebDomainProjects } from "../../scripts/web-domain-projects";
import {
  decodeJson,
  effectTsgo,
  memberOf,
  tempDirs,
  TYPECHECK_TIMEOUT_MS,
  writeFiles,
} from "./config-invariant-helpers";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

writeWebDomainProjects();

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
  references: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String }))),
});

const BOUNDARIES = [
  ["invitation", "web/src/shared/failure-message.ts", true, "参照している domain の file"],
  ["invitation", "web/src/mfa/mfa-code.ts", false, "invitation から mfa の file"],
  ["company", "web/src/account/pages/Profile.ts", false, "company の直下から account の page"],
  ["shared", "web/src/auth/sign-in-client.ts", false, "shared から auth の file"],
  [
    "auth",
    "web/src/account/current-company.ts",
    false,
    "auth から account の file (domain の循環)",
  ],
  [
    "app.account",
    "web/src/app/auth/route.ts",
    false,
    "/account の application から /auth の route",
  ],
  [
    "app.auth",
    "web/src/app/account/route.ts",
    false,
    "/auth の application から /account の route",
  ],
] as const;

const projectPath = (name: string) => `web/domain-projects/${name}.json`;

const referencesOf = (name: string) =>
  (decodeJson(DomainProject, readRepoFile(projectPath(name))).references ?? []).map(({ path }) =>
    basename(path, ".json"),
  );

const reachableFrom = (name: string, seen = new Set<string>()): ReadonlySet<string> => {
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const referenced of referencesOf(name)) reachableFrom(referenced, seen);
  return seen;
};

const canImport = (project: string, file: string) =>
  [...reachableFrom(project)].some((name) => memberOf(projectPath(name))(file));

describe("web の domain の境界は、project references の型で守る (ADR-0025)", () => {
  test.each(
    BOUNDARIES,
  )("%s の project が %s を import できるかは %p (%s)", (project, file, allowed) => {
    expect(repoFiles(file)).toEqual([file]);
    expect(canImport(project, file)).toBe(allowed);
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
