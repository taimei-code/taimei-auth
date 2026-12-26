import { afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { Schema } from "effect";

import oxlintConfig from "../../oxlint.config.mjs";
import { readRepoFile, REPO_ROOT } from "./source-scan";

export { REPO_ROOT };

export const readEnvFile = (path: string) =>
  Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.String))(
    parseEnv(readFileSync(path, "utf8")),
  );

export const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);

export const decodeUnknownRecord = Schema.decodeUnknownSync(UnknownRecord);

const RuleSetting = Schema.Union([Schema.String, Schema.Finite, Schema.Array(Schema.Unknown)]);

export type RuleSetting = typeof RuleSetting.Type;

const RuleSettings = Schema.Record(Schema.String, RuleSetting);

const OxlintConfig = Schema.Struct({
  ignorePatterns: Schema.optionalKey(Schema.Array(Schema.String)),
  categories: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  rules: Schema.optionalKey(RuleSettings),
  overrides: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        files: Schema.Array(Schema.String),
        rules: Schema.optionalKey(RuleSettings),
      }),
    ),
  ),
});

export type OxlintConfig = typeof OxlintConfig.Type;

type Decoder = Schema.ConstraintDecoder<unknown>;

const decodeParsed =
  (parse: (text: string) => unknown) =>
  <S extends Decoder>(schema: S, text: string): S["Type"] =>
    Schema.decodeUnknownSync(schema)(parse(text));

export const decodeJson = decodeParsed(JSON.parse);

export const decodeJsonc = decodeParsed(Bun.JSONC.parse);

export const decodeYaml = decodeParsed(Bun.YAML.parse);

export const decodeToml = decodeParsed(Bun.TOML.parse);

export function symmetricDifference(a: string[], b: string[]): string[] {
  return [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
}

export function readOxlintConfig(): OxlintConfig {
  return Schema.decodeUnknownSync(OxlintConfig)(oxlintConfig);
}

let effectTsgoExecutable: string | undefined;

export function effectTsgo(): string {
  if (effectTsgoExecutable === undefined) {
    const resolved = spawnSync(join(REPO_ROOT, "node_modules/.bin/effect-tsgo"), ["get-exe-path"], {
      encoding: "utf8",
    }).stdout.trim();
    if (!existsSync(resolved)) {
      throw new Error(`effect-tsgo の実行 file を解決できない: ${resolved}`);
    }
    effectTsgoExecutable = resolved;
  }
  return effectTsgoExecutable;
}

export const writeFiles = (root: string, files: Readonly<Record<string, string>>): string => {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
};

export const tempDirs = () => {
  const created: string[] = [];
  afterAll(() => {
    for (const dir of created) rmSync(dir, { recursive: true, force: true });
  });
  return (prefix: string, files: Readonly<Record<string, string>> = {}): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    created.push(dir);
    return writeFiles(dir, files);
  };
};

export const TYPECHECK_TIMEOUT_MS = 60_000;

type TypecheckResult = { exitCode: number; output: string };

export function typecheckProject({
  prefix,
  files,
  tsconfig,
}: {
  prefix: string;
  files: Readonly<Record<string, string>>;
  tsconfig: object;
}): TypecheckResult {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    symlinkSync(join(REPO_ROOT, "node_modules"), join(directory, "node_modules"));
    writeFiles(directory, { ...files, "tsconfig.json": JSON.stringify(tsconfig) });
    const result = spawnSync(
      effectTsgo(),
      ["--noEmit", "--pretty", "false", "-p", "tsconfig.json"],
      { cwd: directory, encoding: "utf8", timeout: TYPECHECK_TIMEOUT_MS },
    );
    if (result.error !== undefined || result.status === null) {
      throw new Error(`型検査が走らなかった: ${result.error?.message ?? result.signal}`);
    }
    return { exitCode: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const DIAGNOSTIC_SEVERITIES = ["error", "warning", "message", "suggestion"] as const;

type DiagnosticLocation = {
  readonly file: string;
  readonly line: number;
  readonly column: number;
};

type Diagnostic = {
  readonly location: DiagnosticLocation | undefined;
  readonly severity: (typeof DIAGNOSTIC_SEVERITIES)[number];
  readonly code: string;
};

const DIAGNOSTIC_LINE = new RegExp(
  `^(?:(.+?)\\((\\d+),(\\d+)\\): )?(${DIAGNOSTIC_SEVERITIES.join("|")}) (TS\\d+):`,
  "gm",
);

export const diagnosticsOf = (output: string): readonly Diagnostic[] =>
  [...output.matchAll(DIAGNOSTIC_LINE)].flatMap(([, file, line, column, severity, code]) => {
    const matched = DIAGNOSTIC_SEVERITIES.find((each) => each === severity);
    return code === undefined || matched === undefined
      ? []
      : [
          {
            location:
              file === undefined ? undefined : { file, line: Number(line), column: Number(column) },
            severity: matched,
            code,
          },
        ];
  });

const SYNTAX_ERROR = /^TS1\d{3}$/;

export function typecheckSources(
  prefix: string,
  files: Readonly<Record<string, string>>,
): ReadonlyMap<string, readonly string[]> {
  const { exitCode, output } = typecheckProject({
    prefix,
    files,
    tsconfig: {
      extends: join(REPO_ROOT, "tsconfig.json"),
      compilerOptions: { composite: false, rootDir: "/" },
      include: Object.keys(files),
      exclude: [],
    },
  });
  const codes = new Map(Object.keys(files).map((file) => [file, new Set<string>()]));
  const diagnostics = diagnosticsOf(output);
  const disagreesWithExitCode = (diagnostics.length === 0) !== (exitCode === 0);
  const stoppedBeforeTypes = diagnostics.some(({ code }) => SYNTAX_ERROR.test(code));
  const outsideFiles = diagnostics.some(({ location }) => !codes.has(location?.file ?? ""));
  if (disagreesWithExitCode || stoppedBeforeTypes || outsideFiles) {
    throw new Error(
      `例の file ごとの診断として読めない (終了コード ${exitCode}、構文の誤り、例の外の誤り):\n${output}`,
    );
  }
  for (const { location, code } of diagnostics) codes.get(location?.file ?? "")?.add(code);
  return new Map([...codes].map(([file, found]) => [file, [...found]]));
}

const ShownConfig = Schema.Struct({
  compilerOptions: Schema.Struct({ noEmit: Schema.optionalKey(Schema.Boolean) }),
  files: Schema.optionalKey(Schema.Array(Schema.String)),
});

export function showConfig(project: string) {
  const { stdout } = spawnSync(effectTsgo(), ["--showConfig", "-p", project], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const { compilerOptions, files = [] } = decodeJson(ShownConfig, stdout);
  return {
    noEmit: compilerOptions.noEmit === true,
    files: files.map((file) => join(dirname(project), file)),
  };
}

const PackageDependencies = Schema.Struct({
  scripts: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  patchedDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

export function readPackageJson(): typeof PackageDependencies.Type {
  return decodeJson(PackageDependencies, readRepoFile("package.json"));
}

export function workflowFileNames(): string[] {
  return readdirSync(join(REPO_ROOT, ".github/workflows")).filter((name) => /\.ya?ml$/.test(name));
}

export function workspacePackageNames(): string[] {
  const packagesDir = join(REPO_ROOT, "packages");
  return readdirSync(packagesDir).filter((name) =>
    existsSync(join(packagesDir, name, "package.json")),
  );
}

export const NON_PRODUCTION_DIRS = ["db/testing", "testing", "web/non-production"];

export const readWorkflow = <S extends Decoder>(name: string, schema: S): S["Type"] =>
  decodeYaml(schema, readRepoFile(`.github/workflows/${name}`));

export const indexOfStepRunning = (steps: readonly { run?: string }[], fragment: string): number =>
  steps.findIndex(({ run = "" }) => run.includes(fragment));
