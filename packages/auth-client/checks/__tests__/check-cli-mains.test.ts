import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REPO_ROOT } from "../base-ref";
import { git, withoutGitVariables } from "./git-fixture";

const SDK = "packages/auth-client";
const COMMITTED_PARTS = ["package.json", "api", "src", "checks"];
const DEPENDENCIES = ["effect", "typescript"];

const CONTRACT_WITHOUT_ENDPOINTS = `import { HttpApi, HttpApiGroup } from "effect/http-api";
export class ConsumerApi extends HttpApi.make("consumer-api").add(HttpApiGroup.make("consumer")) {}
`;

const CLIS = [
  {
    cli: "consumer-api-breaking.ts",
    noBreaking: "consumer の API 契約: 破壊的変更なし\n",
    cannotJudge: "consumer の API 契約の検査は判定できない: ",
    headFile: "src/consumer-api.ts",
    brokenHead: CONTRACT_WITHOUT_ENDPOINTS,
    found: /: 変更後に無い$/m,
  },
  {
    cli: "export-surface-breaking.ts",
    noBreaking: "SDK の export: 破壊的変更なし\n",
    cannotJudge: "SDK の export の検査は判定できない: ",
    headFile: "api/consumer-api.d.ts",
    brokenHead: "export {};\n",
    found: /^\.\/consumer-api の ConsumerApi \(値\) が無い$/m,
  },
];

let repo = "";

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "check-cli-mains-"));
  for (const part of COMMITTED_PARTS) {
    cpSync(join(REPO_ROOT, SDK, part), join(repo, SDK, part), { recursive: true });
  }
  git(repo, "init", "--quiet");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "base");
  mkdirSync(join(repo, SDK, "node_modules"));
  for (const dependency of DEPENDENCIES) {
    symlinkSync(
      dirname(Bun.resolveSync(`${dependency}/package.json`, join(REPO_ROOT, SDK, "checks"))),
      join(repo, SDK, "node_modules", dependency),
    );
  }
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

const runCheck = async (cli: string, ...args: string[]) => {
  const child = Bun.spawn([process.execPath, join(repo, SDK, "checks", cli), ...args], {
    cwd: repo,
    env: withoutGitVariables,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
};

const SPAWN_TIMEOUT_MS = 30_000;

describe("破壊的変更の検査の CLI は、一時の git repo に写した SDK で、exit code と出力の約束を守る", () => {
  test.each(CLIS)(
    "$cli: base と同じ tree は exit 0 で、stdout に「破壊的変更なし」の 1 行だけを出す",
    async ({ cli, noBreaking }) => {
      expect(await runCheck(cli, "HEAD")).toEqual({ exitCode: 0, stdout: noBreaking, stderr: "" });
    },
    SPAWN_TIMEOUT_MS,
  );

  test.each(CLIS)(
    "$cli: ref を渡さないと exit 2 で、stderr に検査の名前と usage を出す",
    async ({ cli, cannotJudge }) => {
      const { exitCode, stdout, stderr } = await runCheck(cli);

      expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
      expect(stderr).toBe(`${cannotJudge}usage: bun ${SDK}/checks/${cli} <base ref>\n`);
    },
    SPAWN_TIMEOUT_MS,
  );

  test.each(CLIS)(
    "$cli: repo に無い ref は exit 2 で、stderr に判定できない理由を出す",
    async ({ cli, cannotJudge }) => {
      const { exitCode, stdout, stderr } = await runCheck(cli, "no-such-ref");

      expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
      expect(stderr).toStartWith(`${cannotJudge}no-such-ref の`);
    },
    SPAWN_TIMEOUT_MS,
  );

  test.each(CLIS)(
    "$cli: base にあるものを消した tree は exit 100 で、消えたものを stderr に出し、stdout には何も出さない",
    async ({ cli, headFile, brokenHead, found }) => {
      const head = join(repo, SDK, headFile);
      const original = readFileSync(head, "utf8");
      writeFileSync(head, brokenHead);
      try {
        const { exitCode, stdout, stderr } = await runCheck(cli, "HEAD");

        expect({ exitCode, stdout }).toEqual({ exitCode: 100, stdout: "" });
        expect(stderr).toMatch(found);
      } finally {
        writeFileSync(head, original);
      }
    },
    SPAWN_TIMEOUT_MS,
  );
});
