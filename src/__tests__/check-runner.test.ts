import { expect, test } from "bun:test";
import { REPO_ROOT } from "./config-invariant-helpers";

const runChecks = (...args: string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(["bun", "scripts/check.ts", ...args], {
    cwd: REPO_ROOT,
  });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
};

test.each([
  ["表に無い名前", ["no-such-check"], "知らない検査: no-such-check"],
  ["検査が複数ある job の名前と引数", ["lint", "--fix"], "引数を渡せない: --fix"],
])(
  "bun run check に%sを渡すと、何も流さずに理由を出して落ちる (書き間違いや、届かない引数が、通った検査に見えない)",
  (_, args, reason) => {
    const { exitCode, stdout, stderr } = runChecks(...args);

    expect(exitCode).not.toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain(reason);
  },
);
