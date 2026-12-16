import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { reasonOf } from "./check-cli";

class BaseUnavailable extends Schema.TaggedError<BaseUnavailable>()("BaseUnavailable", {
  ref: Schema.String,
  reason: Schema.String,
}) {}

export const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const ENV_WITHOUT_GIT_VARIABLES = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

export const extractBase = (
  ref: string,
  paths: ReadonlyArray<string>,
  dir: string,
  repo: string = REPO_ROOT,
) =>
  Effect.try({
    try: () => {
      const commit = Bun.spawnSync(
        ["git", "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
        { cwd: repo, env: ENV_WITHOUT_GIT_VARIABLES, stdout: "pipe", stderr: "pipe" },
      );
      const archive = Bun.spawnSync(
        ["git", "archive", commit.stdout.toString().trim(), "--", ...paths],
        {
          cwd: repo,
          env: ENV_WITHOUT_GIT_VARIABLES,
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const extracted = Bun.spawnSync(["tar", "-x", "-C", dir], {
        stdin: archive.stdout,
        stderr: "pipe",
      });
      if (commit.exitCode !== 0 || archive.exitCode !== 0 || extracted.exitCode !== 0) {
        throw new Error(
          `${ref} の ${paths.join("、")} を取り出せない: ${archive.stderr.toString()}${extracted.stderr.toString()}`,
        );
      }
    },
    catch: (cause) => new BaseUnavailable({ ref, reason: reasonOf(cause) }),
  });
