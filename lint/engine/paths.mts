import { existsSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { memo } from "./ast.mts";

export const configRootOf: (dir: string) => string = memo((dir) =>
  existsSync(join(dir, "oxlint.config.mts")) || dirname(dir) === dir
    ? dir
    : configRootOf(dirname(dir)),
);

export const pathFromConfigRoot = memo((filename) =>
  relative(configRootOf(dirname(filename)), filename)
    .split("\\")
    .join("/"),
);

const GLOB_TOKENS: Readonly<Record<string, string>> = {
  "**/": "(?:.*/)?",
  "**": ".*",
  "*": "[^/]*",
};

export const globPattern = memo(
  (glob) =>
    new RegExp(
      `^${glob.replace(/\*\*\/|\*\*|\*|[.+^$()|[\]\\]/g, (token) => GLOB_TOKENS[token] ?? `\\${token}`)}$`,
    ),
);

export const matchesAny = (path: string, globs: readonly string[]) =>
  globs.some((glob) => globPattern(glob).test(path));

const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

export const isCodeFile = (path: string) => CODE_EXTENSION.test(path);

export const moduleIdOf = (path: string) =>
  path.replace(CODE_EXTENSION, "").replace(/\/index$/, "");

export const matchesModule = (moduleId: string, glob: string) =>
  globPattern(glob).test(moduleId) || (glob.endsWith("/**") && moduleId === glob.slice(0, -3));

export type RepoPath = `${
  | "db"
  | "e2e"
  | "infra"
  | "lint"
  | "management"
  | "packages"
  | "scripts"
  | "src"
  | "testing"
  | "web"}/${string}`;

export const TSCONFIG_PATH_ALIASES = [
  { prefix: "@core/", directory: "src" },
  { prefix: "@/", directory: "" },
] as const;

export const importTargetOf = (filename: string, specifier: string): string => {
  const alias = TSCONFIG_PATH_ALIASES.find(({ prefix }) => specifier.startsWith(prefix));
  if (alias !== undefined) {
    return posix.join(alias.directory, specifier.slice(alias.prefix.length));
  }
  return specifier.startsWith(".")
    ? pathFromConfigRoot(resolve(dirname(filename), specifier))
    : specifier;
};

export const packageNameOf = (specifier: string): string =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
