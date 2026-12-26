import { env } from "node:process";

export type Job = "check" | "lint" | "test" | "e2e" | "docker";

export type Step = {
  readonly command: string;
  readonly needs?: readonly Preparation[];
};

export type Check = Step & { readonly job: Job };

export type Preparation =
  | "packages"
  | "workerTypes"
  | "domainProjects"
  | "database"
  | "nonProductionWeb"
  | "testingServer"
  | "images"
  | "testingImage";

export const PREPARATIONS: Readonly<Record<Preparation, Step>> = {
  packages: { command: "bun run build:packages" },
  workerTypes: { command: "bun run types" },
  domainProjects: { command: "bun scripts/web-domain-projects.ts" },
  database: { command: "bash testing/postgres.sh" },
  nonProductionWeb: { command: "bun run build:web:non-production", needs: ["packages"] },
  testingServer: { command: "bun testing/bundle-server.ts", needs: ["nonProductionWeb"] },
  images: { command: "bash scripts/pull-testing-images.sh" },
  testingImage: {
    command:
      "docker build -q -f testing/Dockerfile -t taimei-auth-testing packages/auth-client-non-production/server",
    needs: ["testingServer", "images"],
  },
};

const BASE = env.CI === undefined ? "origin/main" : "HEAD^1";

const FOR_TYPES = ["packages", "workerTypes", "domainProjects"] as const;

export const CHECKS = {
  audit: { job: "check", command: "bun run audit" },
  sdkCompatibility: {
    job: "check",
    command: `bun packages/auth-client/checks/compare-api-copies.ts ${BASE}`,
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
  format: { job: "lint", command: "node_modules/.bin/biome format" },
  deadCode: {
    job: "lint",
    command: `node_modules/.bin/fallow dead-code && node_modules/.bin/fallow audit --base ${BASE}`,
    needs: ["packages"],
  },
  shellcheck: { job: "lint", command: "git ls-files '*.sh' | xargs shellcheck" },
  unit: {
    job: "test",
    command: "bun testing/run-tests.ts",
    needs: ["packages", "database"],
  },
  e2e: {
    job: "e2e",
    command: "bun testing/e2e.ts",
    needs: ["nonProductionWeb", "database"],
  },
  productionTree: {
    job: "docker",
    command: 'bash scripts/build-production-tree.sh "$(mktemp -d)"',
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
