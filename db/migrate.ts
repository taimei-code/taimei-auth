import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "./client";
import { applyManualSql } from "./manual-sql";

await migrate(db, { migrationsFolder: join(import.meta.dir, "..", "drizzle") });
console.log("[migrate] migrations are up to date.");
const applied = await db.transaction(applyManualSql);
console.log(`[migrate] applied ${applied.length} manual SQL file(s).`);
const { rows: unvalidated } = await db.execute<{ name: string }>(
  sql`SELECT conrelid::regclass || '.' || conname AS name FROM pg_constraint WHERE NOT convalidated ORDER BY 1`,
);
console.log(
  `[migrate] constraints not validated: ${unvalidated.map(({ name }) => name).join(", ") || "none"}`,
);
process.exit(0);
