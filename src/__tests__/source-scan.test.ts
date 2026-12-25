import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { valueImportsOf } from "./source-scan";

test("valueImportsOf は、型だけの import を除き、再 export と動的 import と副作用の import を含めて、実行時に読み込む import だけを返す", () => {
  const source = [
    'import type { A } from "./type-only";',
    'import { type B } from "./inline-type-only";',
    'import { c } from "./value";',
    'export { d } from "./re-export";',
    'export type { E } from "./type-re-export";',
    `const f = await ${["imp", "ort("].join("")}"./dynamic");`,
    'import "./side-effect";',
  ].join("\n");

  const dir = mkdtempSync(join(tmpdir(), "source-scan-"));
  try {
    writeFileSync(join(dir, "sample.ts"), source);
    expect(valueImportsOf(join(dir, "sample.ts")).toSorted()).toEqual([
      "./dynamic",
      "./re-export",
      "./side-effect",
      "./value",
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
