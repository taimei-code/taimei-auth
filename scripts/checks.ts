import { env } from "node:process";

export type Job = "check" | "lint" | "test" | "e2e";

export type Step = {
  readonly command: string;
  readonly needs: readonly Preparation[];
};

export type Check = Step & { readonly job: Job };

export type Preparation =
  | "releaseAge"
  | "dependencies"
  | "nodeInMemory"
  | "packages"
  | "workerTypes"
  | "domainProjects"
  | "database"
  | "nonProductionWeb"
  | "testingServer";

const { base, treeSource } =
  env.GITHUB_ACTIONS === undefined
    ? { base: '"$(git merge-base origin/main HEAD)"', treeSource: "--worktree" }
    : { base: "HEAD^1", treeSource: "HEAD" };

export const PREPARATIONS: Readonly<Record<Preparation, Step>> = {
  releaseAge: { command: `bun scripts/check-lockfile-release-age.ts ${base}`, needs: [] },
  dependencies: {
    command: "bun install --frozen-lockfile --ignore-scripts",
    needs: ["releaseAge"],
  },
  nodeInMemory: { command: 'cat "$(command -v node)" >/dev/null', needs: [] },
  database: { command: "bash testing/postgres.sh", needs: [] },
  packages: { command: "bun run build:packages", needs: ["dependencies", "nodeInMemory"] },
  workerTypes: { command: "bun run types", needs: ["dependencies", "nodeInMemory"] },
  domainProjects: { command: "bun scripts/web-domain-projects.ts", needs: [] },
  nonProductionWeb: { command: "bun run build:web:non-production", needs: ["packages"] },
  testingServer: { command: "bun testing/bundle-server.ts", needs: ["nonProductionWeb"] },
};

const FOR_TYPES = ["packages", "workerTypes", "domainProjects"] as const;

export const CHECKS = {
  audit: { job: "check", command: "bun run audit", needs: [] },
  sdkCompatibility: {
    job: "check",
    command: `bun packages/auth-client/checks/compare-api-copies.ts ${base}`,
    needs: ["dependencies"],
  },
  types: {
    job: "check",
    command:
      "node_modules/.bin/effect-tsgo tsc -b tsconfig.check.json --force --checkers 1 --builders 4",
    needs: FOR_TYPES,
  },
  oxlint: {
    job: "lint",
    command:
      "node_modules/.bin/oxlint --type-aware --disable-nested-config --deny-warnings --report-unused-disable-directives",
    needs: FOR_TYPES,
  },
  format: { job: "lint", command: "node_modules/.bin/biome format", needs: ["dependencies"] },
  deadCode: {
    job: "lint",
    command: `node_modules/.bin/fallow dead-code && node_modules/.bin/fallow audit --base ${base}`,
    needs: ["packages"],
  },
  shellcheck: { job: "lint", command: "git ls-files '*.sh' | xargs shellcheck", needs: [] },
  unit: {
    job: "test",
    command: "bun testing/run-tests.ts",
    needs: ["packages", "domainProjects", "database"],
  },
  e2e: { job: "e2e", command: "bun testing/e2e.ts", needs: ["nonProductionWeb", "database"] },
  productionTree: {
    job: "lint",
    command: `tree=$(mktemp -d) && trap 'rm -rf "$tree"' EXIT && bash scripts/build-production-tree.sh "$tree/production" ${treeSource}`,
    needs: ["dependencies"],
  },
  stagingBundle: {
    job: "lint",
    command: "bash scripts/bundle-staging.sh",
    needs: ["nonProductionWeb"],
  },
  packedServer: {
    job: "lint",
    command: "bun testing/smoke/packed-server.ts",
    needs: ["testingServer", "database"],
  },
} satisfies Record<string, Check>;
