import { env } from "node:process";

export type Job = "check" | "lint" | "test" | "e2e" | "docker";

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
  | "testingServer"
  | "images"
  | "testingImage";

const BASE = env.GITHUB_ACTIONS === undefined ? "origin/main" : "HEAD^1";

export const PREPARATIONS: Readonly<Record<Preparation, Step>> = {
  releaseAge: { command: `bun scripts/check-lockfile-release-age.ts ${BASE}`, needs: [] },
  dependencies: {
    command: "bun install --frozen-lockfile --ignore-scripts",
    needs: ["releaseAge"],
  },
  nodeInMemory: { command: 'cat "$(command -v node)" >/dev/null', needs: [] },
  database: { command: "bash testing/postgres.sh", needs: [] },
  images: { command: "bash scripts/pull-testing-images.sh", needs: [] },
  packages: { command: "bun run build:packages", needs: ["dependencies", "nodeInMemory"] },
  workerTypes: { command: "bun run types", needs: ["dependencies", "nodeInMemory"] },
  domainProjects: { command: "bun scripts/web-domain-projects.ts", needs: [] },
  nonProductionWeb: { command: "bun run build:web:non-production", needs: ["packages"] },
  testingServer: { command: "bun testing/bundle-server.ts", needs: ["nonProductionWeb"] },
  testingImage: {
    command:
      "docker build -q -f testing/Dockerfile -t taimei-auth-testing packages/auth-client-non-production/server",
    needs: ["testingServer", "images"],
  },
};

const FOR_TYPES = ["packages", "workerTypes", "domainProjects"] as const;

export const CHECKS = {
  audit: { job: "check", command: "bun run audit", needs: [] },
  sdkCompatibility: {
    job: "check",
    command: `bun packages/auth-client/checks/compare-api-copies.ts ${BASE}`,
    needs: ["dependencies"],
  },
  types: {
    job: "check",
    command:
      "node_modules/.bin/effect-tsgo tsc -b tsconfig.check.json --force --checkers 1 --builders 4",
    needs: FOR_TYPES,
  },
  lint: {
    job: "lint",
    command:
      "node_modules/.bin/oxlint --type-aware --disable-nested-config --deny-warnings --report-unused-disable-directives",
    needs: FOR_TYPES,
  },
  format: { job: "lint", command: "node_modules/.bin/biome format", needs: ["dependencies"] },
  deadCode: {
    job: "lint",
    command: `node_modules/.bin/fallow dead-code && node_modules/.bin/fallow audit --base ${BASE}`,
    needs: ["packages"],
  },
  shellcheck: { job: "lint", command: "git ls-files '*.sh' | xargs shellcheck", needs: [] },
  unit: { job: "test", command: "bun testing/run-tests.ts", needs: ["packages", "database"] },
  e2e: { job: "e2e", command: "bun testing/e2e.ts", needs: ["packages", "database"] },
  productionTree: {
    job: "lint",
    command: 'bash scripts/build-production-tree.sh "$(mktemp -d)"',
    needs: ["dependencies"],
  },
  stagingBundle: {
    job: "docker",
    command: "bash scripts/bundle-staging.sh",
    needs: ["nonProductionWeb"],
  },
  packedServer: {
    job: "docker",
    command: "bun testing/smoke/packed-server.ts",
    needs: ["testingServer", "database"],
  },
  testingImage: {
    job: "docker",
    command: "bash scripts/testing-image-smoke.sh taimei-auth-testing",
    needs: ["testingImage"],
  },
} satisfies Record<string, Check>;
