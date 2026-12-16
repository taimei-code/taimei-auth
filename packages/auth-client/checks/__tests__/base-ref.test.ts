import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { extractBase } from "../base-ref";

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const scratch = () => {
  const directory = mkdtempSync(join(tmpdir(), "base-ref-"));
  directories.push(directory);
  return directory;
};

const withoutGitVariables = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

const git = (repo: string, ...args: string[]) => {
  const result = Bun.spawnSync(
    [
      "git",
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: repo, env: withoutGitVariables },
  );
  expect(result.exitCode).toBe(0);
};

const repoWithCommittedSdk = () => {
  const repo = scratch();
  mkdirSync(join(repo, "sdk/api"), { recursive: true });
  writeFileSync(join(repo, "sdk/package.json"), "{}");
  writeFileSync(join(repo, "sdk/api/index.d.ts"), "export declare const a = 1;\n");
  writeFileSync(join(repo, "sdk/notes.md"), "not extracted\n");
  git(repo, "init", "--quiet");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "base");
  return repo;
};

describe("base の ref から、指定した path だけを一時 dir に取り出す", () => {
  test("ref の commit にある path を取り出し、指定しない path は取り出さない", async () => {
    const repo = repoWithCommittedSdk();
    const dir = scratch();

    await Effect.runPromise(extractBase("HEAD", ["sdk/package.json", "sdk/api"], dir, repo));

    expect(existsSync(join(dir, "sdk/package.json"))).toBe(true);
    expect(existsSync(join(dir, "sdk/api/index.d.ts"))).toBe(true);
    expect(existsSync(join(dir, "sdk/notes.md"))).toBe(false);
  });

  test("存在しない ref は、取り出せないとして失敗する", async () => {
    const repo = repoWithCommittedSdk();

    const failure = await Effect.runPromise(
      Effect.flip(extractBase("no-such-ref", ["sdk/api"], scratch(), repo)),
    );

    expect(failure).toMatchObject({ _tag: "BaseUnavailable", ref: "no-such-ref" });
  });

  test("ref の commit に無い path は、取り出せないとして失敗する (api/ を持たない ref は判定できない)", async () => {
    const repo = repoWithCommittedSdk();

    const failure = await Effect.runPromise(
      Effect.flip(extractBase("HEAD", ["sdk/missing"], scratch(), repo)),
    );

    expect(failure).toMatchObject({ _tag: "BaseUnavailable", ref: "HEAD" });
  });
});
