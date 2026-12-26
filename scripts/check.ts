import { type ChildProcess, spawn } from "node:child_process";
import { argv, cwd, env, exit, on } from "node:process";
import { type Check, CHECKS, type Preparation, PREPARATIONS, type Step } from "./checks";

const all: ReadonlyArray<readonly [string, Check]> = Object.entries(CHECKS);
const [, , wanted, ...given] = argv;
const chosen = all.filter(
  ([name, { job }]) => wanted === undefined || [name, job].includes(wanted),
);
if (chosen.length === 0) throw new Error(`知らない検査: ${wanted}`);
if (chosen.length > 1 && given.length > 0) {
  throw new Error(
    `${wanted} は検査が ${chosen.length} つあるので、引数を渡せない: ${given.join(" ")}`,
  );
}

const running = new Set<ChildProcess>();
on("SIGINT", () => {});
on("SIGTERM", () => running.forEach((child) => child.kill("SIGTERM")));

const run = (name: string, command: string, live: boolean) =>
  new Promise<boolean>((resolve) => {
    const started = performance.now();
    const output: string[] = [];
    const child = spawn("bash", ["-c", `${command} "$@"`, name, ...(live ? given : [])], {
      stdio: live ? "inherit" : ["ignore", "pipe", "pipe"],
      env: { ...env, TAIMEI_AUTH_TREE_WITH_FRESH_SDK: cwd() },
    });
    running.add(child);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8").on("data", (chunk: string) => output.push(chunk));
    }
    child.on("close", (code) => {
      running.delete(child);
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const passed = code === 0;
      console.log(`${passed ? "✓" : "✗"} ${name} ${seconds}s`);
      const lines = output.join("").split("\n");
      for (const line of passed ? lines.filter((each) => each.startsWith("::")) : lines) {
        console.log(line);
      }
      resolve(passed);
    });
  });

const prepared = new Map<Preparation, Promise<boolean>>();

const prepare = (name: Preparation): Promise<boolean> => {
  const preparing = prepared.get(name) ?? ready(`(${name})`, PREPARATIONS[name]);
  prepared.set(name, preparing);
  return preparing;
};

const ready = async (name: string, { command, needs }: Step, live = false) =>
  (await Promise.all(needs.map(prepare))).every(Boolean) && run(name, command, live);

const results = await Promise.all(
  chosen.map(([name, check]) => ready(name, check, chosen.length === 1)),
);
exit(results.every(Boolean) ? 0 : 1);
