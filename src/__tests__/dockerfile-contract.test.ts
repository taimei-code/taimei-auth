import { describe, expect, test } from "bun:test";
import { workspacePackageNames } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

function fromTokens(line: string): string[] | null {
  const match = /^\s*FROM\s+(.+)$/i.exec(line.replace(/#.*$/, ""));
  if (match === null) return null;
  const tokens = (match[1] ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => !token.startsWith("--"));
  return tokens.length === 0 ? null : tokens;
}

function fromStageName(line: string): string | null {
  const tokens = fromTokens(line);
  if (tokens === null) return null;
  const asIndex = tokens.findIndex((token) => token.toUpperCase() === "AS");
  return asIndex === -1 ? null : (tokens[asIndex + 1] ?? null);
}

function stageBody(dockerfile: string, stage: string): string | null {
  const lines = dockerfile.split("\n");
  const start = lines.findIndex((line) => fromStageName(line) === stage);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => fromTokens(line) !== null);
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

interface CopyInstruction {
  sources: string[];
  dest: string;
}

function normalizeCopyPath(token: string): string {
  return token.replace(/^\.\//, "").replace(/\/+$/, "");
}

function copyInstructions(stage: string): CopyInstruction[] {
  return stage.split("\n").flatMap((line) => {
    const args = /^COPY\s+(.+)$/.exec(line.trim())?.[1];
    if (args === undefined) return [];
    const tokens = args.split(/\s+/).filter((token) => !token.startsWith("--"));
    const dest = tokens.at(-1);
    if (tokens.length < 2 || dest === undefined) return [];
    return [{ sources: tokens.slice(0, -1).map(normalizeCopyPath), dest: normalizeCopyPath(dest) }];
  });
}

const MANIFEST_SOURCE = /^(package\.json|bun\.lock|patches|packages\/[^/]+\/package\.json)$/;

function manifestsViolations(dockerfile: string, workspacePackages: string[]): string[] {
  const manifests = stageBody(dockerfile, "manifests");
  if (manifests === null) return ["Dockerfile に manifests stage が無い"];
  const copiedSources = copyInstructions(manifests).flatMap((copy) => copy.sources);
  const offending = copiedSources.filter((source) => !MANIFEST_SOURCE.test(source));
  const missing = workspacePackages
    .filter((name) => !copiedSources.includes(`packages/${name}/package.json`))
    .map(
      (name) =>
        `manifests stage に workspace package ${name} の manifest COPY が無い。次の 1 行を manifests stage に足す: COPY packages/${name}/package.json ./packages/${name}/package.json`,
    );
  if (offending.length === 0) return missing;
  return [
    `manifests stage が manifest 以外を COPY している (${offending.join(", ")})。install layer が source 編集で無効化されるので、manifest (package.json / bun.lock / patches / packages/*/package.json) だけに絞る`,
    ...missing,
  ];
}

function depsViolations(dockerfile: string): string[] {
  const deps = stageBody(dockerfile, "deps");
  if (deps === null) return ["Dockerfile に deps stage が無い"];
  const install = deps.search(/^RUN\s+.*\bbun install\b/m);
  const copy = deps.search(/^COPY\s+packages\s+\.\/packages(\s|$)/m);
  if (install === -1) return ["deps stage に bun install が無い"];
  if (copy === -1) return ["deps stage に COPY packages ./packages が無い"];
  return copy < install
    ? [
        "deps stage で COPY packages ./packages が bun install より前にある。source 編集が install layer を無効化するので COPY は install の後に置く",
      ]
    : [];
}

function lastStageViolations(dockerfile: string): string[] {
  const stageNames = dockerfile
    .split("\n")
    .flatMap((line) => (fromTokens(line) === null ? [] : [fromStageName(line)]));
  if (stageNames.length === 0) return ["Dockerfile に FROM が無い"];
  const last = stageNames.at(-1);
  return last === "dev"
    ? []
    : [
        `Dockerfile の最後の stage が dev でない (実際: ${last ?? "名前なし FROM"})。既定 build target = full toolchain の dev は consumer repo との契約`,
      ];
}

const dockerfileViolations = (dockerfile: string, workspacePackages: string[]) => [
  ...manifestsViolations(dockerfile, workspacePackages),
  ...depsViolations(dockerfile),
  ...lastStageViolations(dockerfile),
];

describe("Dockerfile stage 契約の config invariant", () => {
  test("Dockerfile の regression 4 種 (manifests COPY / workspace manifest 漏れ / deps 順序 / 最終 stage) を検出する", () => {
    const dockerfile = readRepoFile("Dockerfile");
    const packages = workspacePackageNames();
    expect(packages).toContain("auth-client");
    expect(dockerfileViolations(dockerfile, packages)).toEqual([]);

    for (const injected of [
      "COPY packages ./packages",
      "COPY --chown=bun:bun packages ./packages",
      "COPY . .",
      "COPY tsconfig.json ./",
      "COPY db ./db",
    ]) {
      const manifestsRegression = dockerfile.replace(
        "COPY packages/auth-client/package.json ./packages/auth-client/package.json",
        `COPY packages/auth-client/package.json ./packages/auth-client/package.json\n${injected}`,
      );
      expect(dockerfileViolations(manifestsRegression, packages).join("\n")).toContain(
        "manifests stage が manifest 以外を COPY している",
      );
    }

    const missingManifestCopy = dockerfile.replace(
      "COPY packages/auth-client/package.json ./packages/auth-client/package.json\n",
      "",
    );
    expect(dockerfileViolations(missingManifestCopy, packages).join("\n")).toContain(
      "COPY packages/auth-client/package.json ./packages/auth-client/package.json",
    );

    const orderRegression = dockerfile
      .replace(/^COPY packages \.\/packages$/m, "")
      .replace(
        /^(RUN --mount=type=cache[^\n]*bun install[^\n]*)$/m,
        "COPY packages ./packages\n$1",
      );
    expect(dockerfileViolations(orderRegression, packages).join("\n")).toContain(
      "COPY packages ./packages が bun install より前",
    );

    for (const appended of [
      "FROM base AS release",
      "FROM base",
      "FROM --platform=linux/amd64 base AS release",
      "FROM base as release",
      "FROM base AS release # 本番 image",
    ]) {
      expect(dockerfileViolations(`${dockerfile}\n${appended}\n`, packages).join("\n")).toContain(
        "Dockerfile の最後の stage が dev でない",
      );
    }
    const tolerantDev = dockerfile.replace(
      /^FROM web-build AS dev$/m,
      "FROM web-build as dev # 既定 target",
    );
    expect(tolerantDev).not.toBe(dockerfile);
    expect(dockerfileViolations(tolerantDev, packages)).toEqual([]);
  });
});
