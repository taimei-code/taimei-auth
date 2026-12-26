import { join } from "node:path";
import { startServers } from "./servers";

const REPO_ROOT = join(import.meta.dir, "..");

const succeed = async (command: string[]) => {
  const child = Bun.spawn(command, { cwd: REPO_ROOT, stdout: "ignore", stderr: "pipe" });
  if ((await child.exited) !== 0) {
    throw new Error(`${command.join(" ")} が失敗した\n${await new Response(child.stderr).text()}`);
  }
};

const [servers] = await Promise.all([
  succeed(["bun", "run", "build:web:non-production"]).then(startServers),
  succeed(["bunx", "playwright", "install", "--only-shell", "chromium"]),
]);
const playwright = Bun.spawn(["bunx", "playwright", "test", ...process.argv.slice(2)], {
  cwd: REPO_ROOT,
  stdio: ["inherit", "inherit", "inherit"],
  env: { ...process.env, ...servers.env },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => playwright.kill(signal));
}
const exitCode = await playwright.exited;
if (exitCode !== 0) console.error(servers.log());
await servers.stop();
process.exit(exitCode);
