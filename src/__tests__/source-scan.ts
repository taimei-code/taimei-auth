import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TSCONFIG_PATH_ALIASES } from "../../lint/oxlint-plugin.mjs";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

type ScanOptions = {
  readonly include?: readonly string[];
  readonly tests?: "include" | "exclude";
};

const absolute = (path: string): string => (isAbsolute(path) ? path : join(REPO_ROOT, path));

export const readRepoFile = (path: string): string => readFileSync(absolute(path), "utf8");

const fromRepoRoot = (path: string): string =>
  path.startsWith(`${REPO_ROOT}/`) ? path.slice(REPO_ROOT.length + 1) : path;

const transpiler = new Bun.Transpiler({ loader: "ts" });

export const valueImportsOf = (file: string): string[] =>
  transpiler.scanImports(readFileSync(absolute(file), "utf8")).map(({ path }) => path);

const aliasOf = (specifier: string) =>
  TSCONFIG_PATH_ALIASES.find(({ prefix }) => specifier.startsWith(prefix));

const isSourceImport = (specifier: string) =>
  specifier.startsWith(".") || aliasOf(specifier) !== undefined;

const resolveSourceImport = (fromFile: string, specifier: string): string | null => {
  const alias = aliasOf(specifier);
  const base = alias
    ? join(REPO_ROOT, alias.directory, specifier.slice(alias.prefix.length))
    : join(dirname(absolute(fromFile)), specifier);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
};

type ImportViolation = { readonly file: string; readonly specifier: string };

export const disallowedImportsReachableFrom = (
  startFiles: readonly string[],
  isAllowedPackage: (specifier: string) => boolean,
): ImportViolation[] => {
  const queue = startFiles.map(absolute);
  const seen = new Set(queue);
  const violations: ImportViolation[] = [];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    for (const specifier of valueImportsOf(file).filter((each) => !each.endsWith(".json"))) {
      if (!isSourceImport(specifier)) {
        if (!isAllowedPackage(specifier)) violations.push({ file: fromRepoRoot(file), specifier });
        continue;
      }
      const resolved = resolveSourceImport(file, specifier);
      if (resolved === null) {
        violations.push({ file: fromRepoRoot(file), specifier });
      } else if (!seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
  }
  return violations;
};

export const repoFiles = (...pathspecs: string[]): string[] =>
  execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...pathspecs],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter((file) => file !== "" && existsSync(join(REPO_ROOT, file)));

export const sourceFiles = (
  target: string | readonly string[],
  { include = ["*.ts", "*.tsx"], tests = "include" }: ScanOptions = {},
): string[] => {
  const names = include.map((glob) => new Bun.Glob(glob));
  return repoFiles(...[target].flat())
    .filter(
      (path) =>
        (tests === "include" || !path.includes("__tests__/")) &&
        names.some((name) => name.match(basename(path))),
    )
    .sort();
};

export const grepFiles = (
  pattern: string,
  target: string | readonly string[],
  options?: ScanOptions,
): string[] =>
  sourceFiles(target, options).filter((path) =>
    new RegExp(pattern, "m").test(readFileSync(absolute(path), "utf8")),
  );
