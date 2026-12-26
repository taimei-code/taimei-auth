import { spawn } from "node:child_process";
import { argv, exit } from "node:process";

type Job = "check" | "lint" | "test" | "e2e" | "docker";

type Check = {
  readonly job: Job;
  readonly command: string;
  readonly needs?: readonly Preparation[];
};

const PREPARATIONS = {
  generated: "bun run generate",
  database: "bash testing/postgres.sh",
  browser:
    "timeout 30 bunx playwright install --only-shell chromium || bunx playwright install --only-shell chromium",
  testingImage: "bash scripts/build-testing-image.sh",
} as const;

type Preparation = keyof typeof PREPARATIONS;

const CHECKS = {
  releaseAge: { job: "check", command: "bun scripts/check-lockfile-release-age.ts HEAD^1" },
  audit: { job: "check", command: "bun run audit" },
  sdkCompatibility: {
    job: "check",
    command: "bun packages/auth-client/checks/compare-api-copies.ts HEAD^1",
  },
  types: { job: "check", command: "bun run typecheck", needs: ["generated"] },
  lint: { job: "lint", command: "bun run lint", needs: ["generated"] },
  shellcheck: { job: "lint", command: "git ls-files '*.sh' | xargs shellcheck" },
  unit: { job: "test", command: "bun run test", needs: ["generated", "database"] },
  e2e: {
    job: "e2e",
    command: "bun run test:e2e",
    needs: ["generated", "database", "browser"],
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

const run = (name: string, command: string) =>
  new Promise<boolean>((resolve) => {
    const started = performance.now();
    const output: Buffer[] = [];
    const child = spawn("bash", ["-c", command], { stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk: Buffer) => output.push(chunk));
    }
    child.on("close", (code) => {
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const passed = code === 0;
      console.log(`${passed ? "✓" : "✗"} ${name} ${seconds}s`);
      if (!passed) console.log(Buffer.concat(output).toString());
      resolve(passed);
    });
  });

const prepared = new Map<Preparation, Promise<boolean>>();

const prepare = (name: Preparation) => {
  const running = prepared.get(name) ?? run(`(${name})`, PREPARATIONS[name]);
  prepared.set(name, running);
  return running;
};

const pass = async ([name, { command, needs = [] }]: readonly [string, Check]) =>
  (await Promise.all(needs.map(prepare))).every(Boolean) && run(name, command);

const [, , ...jobs] = argv;
const all: ReadonlyArray<readonly [string, Check]> = Object.entries(CHECKS);
const chosen = all.filter(([, { job }]) => jobs.length === 0 || jobs.includes(job));
if (chosen.length === 0) throw new Error(`知らない job: ${jobs.join(" ")}`);
const results = await Promise.all(chosen.map(pass));
exit(results.every(Boolean) ? 0 : 1);
