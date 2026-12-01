import { spawnSync } from "node:child_process";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const TREE_WITH_FRESH_SDK = "TAIMEI_AUTH_TREE_WITH_FRESH_SDK";

if (process.env[TREE_WITH_FRESH_SDK] !== REPO_ROOT) {
  const build = spawnSync("bun", ["run", "build:packages"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (build.status !== 0) {
    throw new Error(`SDK と本番以外の package の build に失敗した\n${build.stdout}${build.stderr}`);
  }
  process.env[TREE_WITH_FRESH_SDK] = REPO_ROOT;
}
