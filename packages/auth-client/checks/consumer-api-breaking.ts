import { mkdir, rm } from "node:fs/promises";
import { Effect } from "effect";
import { wireBreaks } from "./wire-compat";

const FOUND_BREAKING = 100;
const CONTRACT = "packages/auth-client/src/consumer-api.ts";
const SDK_SOURCE = "packages/auth-client/src";

const [baseRef] = process.argv.slice(2);
if (baseRef === undefined) {
  console.error("usage: bun packages/auth-client/checks/consumer-api-breaking.ts <base ref>");
  process.exit(2);
}

const repo = new URL("../../..", import.meta.url).pathname;
const baseDir = `${repo}node_modules/.cache/consumer-api-base/`;

const git = (...args: ReadonlyArray<string>) =>
  Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });

if (git("cat-file", "-e", `${baseRef}:${CONTRACT}`).exitCode !== 0) {
  console.log(`consumer の API 契約: ${baseRef} に契約が無い (最初の導入)。破壊的変更なし`);
  process.exit(0);
}

await rm(baseDir, { recursive: true, force: true });
await mkdir(baseDir, { recursive: true });
const archive = git("archive", baseRef, "--", SDK_SOURCE);
const extracted = Bun.spawnSync(["tar", "-x", "-C", baseDir], { stdin: archive.stdout });
if (archive.exitCode !== 0 || extracted.exitCode !== 0) {
  console.error(`${baseRef} の ${SDK_SOURCE} を取り出せない`);
  process.exit(1);
}

const base: typeof import("../src/consumer-api") = await import(`${baseDir}${CONTRACT}`);
const head = await import("../src/consumer-api");

const { breaks, compared } = await Effect.runPromise(
  wireBreaks(base.ConsumerApi, head.ConsumerApi),
);

if (breaks.length === 0) {
  console.log(`consumer の API 契約: 破壊的変更なし (比べた標本 ${compared} 個)`);
  process.exit(0);
}
for (const line of breaks) console.error(line);
process.exit(FOUND_BREAKING);
