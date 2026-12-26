import { spawn } from "node:child_process";

type Job = "static" | "test" | "e2e" | "image";
type Check = { readonly job: Job; readonly command: string; readonly needs?: readonly Preparation[] };

const PREPARATIONS = {
  packages: "bun run types && bun scripts/web-domain-projects.ts && bun run build:packages",
  database: "bun run db:migrate && bun run db:migrate-manual",
  browser: "timeout 30 bunx playwright install --only-shell chromium || bunx playwright install --only-shell chromium",
} as const;
type Preparation = keyof typeof PREPARATIONS;

const TSC = '"$(node_modules/.bin/effect-tsgo get-exe-path)"';

const CHECKS: Record<string, Check> = {
  "types:server": { job: "static", command: `${TSC} --noEmit -p tsconfig.json`, needs: ["packages"] },
  "types:testing": { job: "static", command: `${TSC} --noEmit -p testing/tsconfig.json`, needs: ["packages"] },
  "types:web": { job: "static", command: `${TSC} --noEmit -p web/tsconfig.json`, needs: ["packages"] },
  "types:sdk": { job: "static", command: `${TSC} --noEmit -p packages/auth-client/tsconfig.json && ${TSC} --noEmit -p packages/auth-client/checks/tsconfig.json`, needs: ["packages"] },
  "types:web-domains": { job: "static", command: `bash scripts/typecheck-web-domain-projects.sh ${TSC} web/domain-projects/index.json`, needs: ["packages"] },
  oxlint: { job: "static", command: "node_modules/.bin/oxlint --type-aware --disable-nested-config --deny-warnings --report-unused-disable-directives", needs: ["packages"] },
  format: { job: "static", command: "node_modules/.bin/biome format" },
  "dead-code": { job: "static", command: "node_modules/.bin/fallow dead-code", needs: ["packages"] },
  audit: { job: "static", command: "bun run audit" },
  shellcheck: { job: "static", command: "git ls-files '*.sh' | xargs shellcheck" },
  "production-tree": { job: "static", command: 'bash scripts/build-production-tree.sh "$(mktemp -d)"' },
  unit: { job: "test", command: "bash .poc/unit.sh", needs: ["packages", "database"] },
  e2e: { job: "e2e", command: "bun run test:e2e", needs: ["packages", "database", "browser"] },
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
