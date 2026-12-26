import { withServers } from "./servers";

process.exit(
  await withServers(async ({ env, logPath, exited }, interrupted) => {
    const log = Bun.spawn(["tail", "-n", "+1", "-f", logPath], { stdout: "inherit" });
    console.log(`e2e の server: ${env.AUTH_BASE_URL}`);
    const stoppedByUser = await Promise.race([
      interrupted.then(() => true),
      exited.then(() => false),
    ]);
    log.kill();
    return stoppedByUser ? 0 : 1;
  }),
);
