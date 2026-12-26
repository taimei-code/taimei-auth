import { mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createThrowawayDatabase } from "../db/testing/throwaway-database";

const REPO_ROOT = join(import.meta.dir, "..");
const LOCAL_SERVER_DATABASE_URL = "postgres://postgres:password@127.0.0.1:5435/auth";
const START_DEADLINE_MS = 30_000;
const PROBE_DEADLINE_MS = 2_000;
const LOOPBACK = "127.0.0.1";

type Servers = {
  readonly env: { readonly AUTH_BASE_URL: string; readonly AUTH_DATABASE_URL: string };
  readonly log: () => string;
  readonly stop: () => Promise<void>;
};

const portChosenByTheOs = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer().on("error", reject);
    probe.listen(0, LOOPBACK, () => {
      const address = probe.address();
      probe.close(() => {
        if (typeof address === "object" && address !== null) resolve(address.port);
        else reject(new Error("no port was assigned"));
      });
    });
  });

export const run = async (
  command: string[],
  env: Record<string, string | undefined> = process.env,
): Promise<void> => {
  const child = Bun.spawn(command, { cwd: REPO_ROOT, env, stdout: "ignore", stderr: "pipe" });
  if ((await child.exited) !== 0) {
    throw new Error(`${command.join(" ")} failed\n${await new Response(child.stderr).text()}`);
  }
};

const migrate = async (databaseUrl: string): Promise<void> => {
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  await run(["bun", "run", "db:migrate"], env);
  await run(["bun", "run", "db:migrate-manual"], env);
};

const workerEnv = (databaseUrl: string, state: string, port: number) => {
  const baseUrl = `http://localhost:${port}`;
  return {
    ...process.env,
    MFA_TOTP_ENCRYPTION_KEYS:
      process.env.MFA_TOTP_ENCRYPTION_KEYS ?? "v1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    AUTH_SECRET: process.env.AUTH_SECRET ?? "test-auth-secret-for-bun-test-and-e2e-32chars",
    APP_ENV: "development",
    APP_NAME: process.env.APP_NAME ?? "taimei",
    PORT: String(port),
    DEV_IP: LOOPBACK,
    DEV_ENV_FILE: join(state, "dev.env"),
    DATABASE_URL: databaseUrl,
    AUTH_SERVICE_URL: baseUrl,
    AUTH_TRUSTED_ORIGINS: baseUrl,
    AUTH_COOKIE_DOMAIN: "",
    X_LOCAL_OBSERVABILITY: "false",
  };
};

const spawnWorker = (databaseUrl: string, state: string, port: number) => {
  const logPath = join(state, "server.log");
  const logFile = openSync(logPath, "a");
  const worker = Bun.spawn(
    [
      "bash",
      "scripts/wrangler-dev.sh",
      "--config",
      "testing/wrangler.jsonc",
      "--persist-to",
      state,
      "--inspector-port",
      "0",
      "--define",
      "TAIMEI_AUTH_E2E_LOGIN_LINKS:true",
    ],
    {
      cwd: REPO_ROOT,
      detached: true,
      stdin: "ignore",
      stdout: logFile,
      stderr: logFile,
      env: workerEnv(databaseUrl, state, port),
    },
  );
  const killGroup = async () => {
    Bun.spawnSync(["kill", "-KILL", "--", `-${worker.pid}`]);
    await worker.exited;
  };
  return {
    log: () => readFileSync(logPath, "utf8"),
    exited: () => worker.exitCode !== null,
    killGroup,
  };
};

const untilHealthy = async (baseUrl: string, exited: () => boolean): Promise<void> => {
  const deadline = Date.now() + START_DEADLINE_MS;
  while (Date.now() < deadline && !exited()) {
    const healthy = await fetch(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(PROBE_DEADLINE_MS),
    }).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) return;
    await Bun.sleep(50);
  }
  throw new Error(`the auth server did not answer ${baseUrl}/health`);
};

export const startServers = async (): Promise<Servers> => {
  const database = await createThrowawayDatabase(
    process.env.DATABASE_URL ?? LOCAL_SERVER_DATABASE_URL,
  );
  const state = join(REPO_ROOT, ".wrangler", "e2e", database.name);
  let worker: ReturnType<typeof spawnWorker> | undefined;
  const stop = async () => {
    await worker?.killGroup();
    await database.drop();
    rmSync(state, { recursive: true, force: true });
  };
  try {
    await Promise.all([migrate(database.url), run(["bun", "run", "build:web:non-production"])]);
    mkdirSync(state, { recursive: true });
    const port = await portChosenByTheOs();
    const baseUrl = `http://localhost:${port}`;
    worker = spawnWorker(database.url, state, port);
    await untilHealthy(baseUrl, worker.exited);
    return {
      env: { AUTH_BASE_URL: baseUrl, AUTH_DATABASE_URL: database.url },
      log: worker.log,
      stop,
    };
  } catch (error) {
    if (worker) console.error(worker.log());
    await stop();
    throw error;
  }
};
