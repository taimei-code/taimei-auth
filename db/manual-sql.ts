import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { DbTx } from "./transaction";

const manualDir = join(import.meta.dir, "..", "drizzle", "manual");

export async function applyManualSql(tx: DbTx): Promise<string[]> {
  const files = readdirSync(manualDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    console.log(`[migrate] applying drizzle/manual/${f}...`);
    await tx.execute(sql.raw(readFileSync(join(manualDir, f), "utf-8")));
  }
  return files;
}
