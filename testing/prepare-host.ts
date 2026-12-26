import { join } from "node:path";
import { hostEnvironment } from "./host-environment";

const USED_BY_POSTGRES_CLIENT_FOR_OMITTED_CREDENTIALS = new Set(["USER", "HOME"]);

const environment = hostEnvironment(process.env);
for (const name of Object.keys(process.env)) {
  if (!USED_BY_POSTGRES_CLIENT_FOR_OMITTED_CREDENTIALS.has(name)) delete process.env[name];
}
Object.assign(process.env, environment);
process.chdir(join(import.meta.dir, ".."));

for (const step of ["./testing/check-host", "./db/migrate", "./db/migrate-manual"]) {
  const { exitCode } = Bun.spawnSync([process.execPath, "--no-env-file", step], {
    env: process.env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (exitCode !== 0) throw new Error(`${step} が ${exitCode} で終わった`);
}
