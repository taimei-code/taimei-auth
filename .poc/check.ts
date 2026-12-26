import { spawn } from "node:child_process";

type Job = "check" | "test" | "e2e" | "docker";
type Check = { readonly job: Job; readonly command: string; readonly needs?: readonly Preparation[] };

const PREPARATIONS = {
  generated: "bun run generate",
  database: "bun run db:migrate && bun run db:migrate-manual",
  browser: "timeout 30 bunx playwright install --only-shell chromium || bunx playwright install --only-shell chromium",
  "testing-server": "bun run build:testing-server",
} as const;
type Preparation = keyof typeof PREPARATIONS;

const CHECKS: Record<string, Check> = {
  types: { job: "check", command: "node_modules/.bin/effect-tsgo tsc -b tsconfig.check.json --force --checkers 1 --builders 4", needs: ["generated"] },
  oxlint: { job: "check", command: "node_modules/.bin/oxlint --type-aware --disable-nested-config --deny-warnings --report-unused-disable-directives", needs: ["generated"] },
  format: { job: "check", command: "node_modules/.bin/biome format" },
  "dead-code": { job: "check", command: "node_modules/.bin/fallow dead-code && node_modules/.bin/fallow audit", needs: ["generated"] },
  "release-age": { job: "check", command: "bun scripts/check-lockfile-release-age.ts HEAD^1" },
  audit: { job: "check", command: "bun run audit" },
  "sdk-compatibility": { job: "check", command: "bun packages/auth-client/checks/compare-api-copies.ts HEAD^1" },
  shellcheck: { job: "check", command: "git ls-files '*.sh' | xargs shellcheck" },
  "production-tree": { job: "check", command: 'bash scripts/build-production-tree.sh "$(mktemp -d)"' },
  unit: { job: "test", command: "bash .poc/unit.sh", needs: ["generated", "database"] },
  e2e: { job: "e2e", command: "bun run test:e2e", needs: ["generated", "database", "browser"] },
};

const [, , only] = process.argv;
const passes = (name: string, command: string) =>
  new Promise<boolean>((resolve) => {
    const started = performance.now();
    const output: Buffer[] = [];
    const child = spawn("bash", ["-c", command], { stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => output.push(chunk));
    child.on("close", (code) => {
      const text = Buffer.concat(output).toString();
      const kept = text.split("\n").filter((line) => /POC-TIME|^ *\d+ (pass|fail|passed|failed|flaky)|^Ran /.test(line));
      console.log([`${code === 0 ? "✓" : "✗"} ${name} ${((performance.now() - started) / 1000).toFixed(1)}s`, ...(code === 0 ? kept : [text])].join("\n"));
      resolve(code === 0);
    });
  });
const prepared = new Map<Preparation, Promise<boolean>>();
const prepare = (name: Preparation) => {
  const running = prepared.get(name) ?? passes(`(${name})`, PREPARATIONS[name]);
  prepared.set(name, running);
  return running;
};
const run = async ([name, { command, needs = [] }]: [string, Check]) =>
  (await Promise.all(needs.map(prepare))).every(Boolean) && passes(name, command);
const results = await Promise.all(Object.entries(CHECKS).filter(([, { job }]) => !only || job === only).map(run));
process.exit(results.every(Boolean) ? 0 : 1);
