import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Match } from "effect";

import { extractBase, REPO_ROOT } from "./base-ref";
import { exitCodeOfCheck, scratchDirectory } from "./check-cli";
import { describeRemovedExport, readExportSurface, removedExports } from "./export-surface";

const SDK_ROOT = "packages/auth-client";
const BASE_PATHS = [`${SDK_ROOT}/package.json`, `${SDK_ROOT}/api`];

const breaksAgainst = Effect.fnUntraced(function* (ref: string) {
  const dir = yield* scratchDirectory(tmpdir(), "export-surface-base-");
  yield* extractBase(ref, BASE_PATHS, dir);
  const [base, head] = yield* Effect.all(
    [readExportSurface(join(dir, SDK_ROOT)), readExportSurface(join(REPO_ROOT, SDK_ROOT))],
    { concurrency: 2 },
  );
  return removedExports(base, head).map(describeRemovedExport);
}, Effect.scoped);

process.exit(
  await Effect.runPromise(
    exitCodeOfCheck({
      subject: "SDK の export",
      usage: "usage: bun packages/auth-client/checks/export-surface-breaking.ts <base ref>",
      ref: process.argv[2],
      breaksAgainst,
      describeFailure: Match.valueTags({
        BaseUnavailable: ({ ref, reason }) => `${ref} の export を取り出せない (${reason})`,
        ExportSurfaceUnreadable: ({ reason }) => `export を読めない (${reason})`,
      }),
    }),
  ),
);
