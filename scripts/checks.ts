import { env } from "node:process";

export type Job = "check" | "lint" | "test" | "e2e" | "docker";

export type Check = {
  readonly job: Job;
  readonly command: string;
  readonly needs?: readonly Preparation[];
};

export const PREPARATIONS = {
  packages: "bun run build:packages",
  workerTypes: "bun run types",
  domainProjects: "bun scripts/web-domain-projects.ts",
  database: "bash testing/postgres.sh",
  testingImage: "bash scripts/build-testing-image.sh",
} as const;

export type Preparation = keyof typeof PREPARATIONS;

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
    command: "bun run build:web:non-production && bun testing/e2e.ts",
    needs: ["packages", "database"],
  },
  productionTree: {
    job: "docker",
    command: 'bash scripts/build-production-tree.sh "$(mktemp -d)"',
  },
  testingImage: {
    job: "docker",
    command: "bash scripts/testing-image-smoke.sh taimei-auth-testing",
    needs: ["testingImage"],
  },
} satisfies Record<string, Check>;
