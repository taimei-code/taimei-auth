import { join } from "node:path";
import { requireLocalDatabase, withDatabaseName } from "../db/testing/local-database";
import { createTemporaryDatabase } from "../db/testing/temporary-database";
import { WORKER_DATABASE_PREFIX_ENV, workerDatabaseName } from "../db/testing/worker-database-name";
import { writeWebDomainProjects } from "../scripts/web-domain-projects";

const WORKERS = 4;
const STUCK_TEST_AFTER_MS = 20_000;
const INTERRUPTED = 130;
const REPO_ROOT = join(import.meta.dir, "..");

let running: Bun.Subprocess | undefined;
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    interrupted = true;
    running?.kill(signal);
  });
}

const run = async (command: string[], env: Record<string, string> = {}) => {
  if (interrupted) return INTERRUPTED;
  running = Bun.spawn(command, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  });
  return running.exited;
};

const succeed = async (command: string[], env?: Record<string, string>) => {
  const exitCode = await run(command, env);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} が ${exitCode} で終わった`);
};

const url = process.env.DATABASE_URL ?? "";
requireLocalDatabase(url);
await import("./__tests__/build-sdk");
const prefix = `taimei_auth_test_${process.pid}`;
const template = `${prefix}_template`;
const databaseOfNoWorker = withDatabaseName(url, prefix);
const databases: Awaited<ReturnType<typeof createTemporaryDatabase>>[] = [];
let exitCode = 1;
try {
  writeWebDomainProjects();
  databases.push(await createTemporaryDatabase(template));
  const migrating = { DATABASE_URL: withDatabaseName(url, template) };
  await succeed(["bun", "run", "db:migrate"], migrating);
  await succeed(["bun", "run", "db:migrate-manual"], migrating);
  for (let worker = 1; worker <= WORKERS; worker += 1) {
    databases.push(await createTemporaryDatabase(workerDatabaseName(prefix, worker), template));
  }
  exitCode = await run(
    [
      "bun",
      "test",
      `--timeout=${STUCK_TEST_AFTER_MS}`,
      ...Bun.argv.slice(2),
      `--parallel=${WORKERS}`,
      "--no-isolate",
    ],
    {
      DATABASE_URL: databaseOfNoWorker,
      [WORKER_DATABASE_PREFIX_ENV]: prefix,
    },
  );
} catch (error) {
  if (!interrupted) throw error;
  exitCode = INTERRUPTED;
} finally {
  for (const database of databases) await database.drop();
}
process.exit(exitCode);
