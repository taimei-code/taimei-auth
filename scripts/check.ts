import { spawn } from "node:child_process";
import { argv, cwd, env, exit } from "node:process";
import { type Check, CHECKS, type Job, type Preparation, PREPARATIONS, type Step } from "./checks";

const run = (name: string, command: string, live = false) =>
  new Promise<boolean>((resolve) => {
    const started = performance.now();
    const output: string[] = [];
    const child = spawn("bash", ["-c", `${command} "$@"`, name, ...(live ? given : [])], {
      stdio: live ? "inherit" : ["ignore", "pipe", "pipe"],
      env: { ...env, TAIMEI_AUTH_TREE_WITH_FRESH_SDK: cwd() },
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8").on("data", (chunk: string) => output.push(chunk));
    }
    child.on("close", (code) => {
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const passed = code === 0;
      console.log(`${passed ? "✓" : "✗"} ${name} ${seconds}s`);
      if (!passed) console.log(output.join(""));
      resolve(passed);
    });
  });

const prepared = new Map<Preparation, Promise<boolean>>();

const prepare = (name: Preparation): Promise<boolean> => {
  const running = prepared.get(name) ?? ready(`(${name})`, PREPARATIONS[name]);
  prepared.set(name, running);
  return running;
};

const ready = async (name: string, { command, needs = [] }: Step, live = false) =>
  (await Promise.all(needs.map(prepare))).every(Boolean) && run(name, command, live);

const NEEDS_DEV_ENVIRONMENT_DOWN: Job = "docker";

const all: ReadonlyArray<readonly [string, Check]> = Object.entries(CHECKS);
const [, , wanted, ...given] = argv;
const chosen = all.filter(([name, { job }]) =>
  wanted === undefined ? job !== NEEDS_DEV_ENVIRONMENT_DOWN : [name, job].includes(wanted),
);
if (chosen.length === 0) throw new Error(`知らない検査: ${wanted}`);

const results = await Promise.all(
  chosen.map(([name, check]) => ready(name, check, chosen.length === 1)),
);
exit(results.every(Boolean) ? 0 : 1);
