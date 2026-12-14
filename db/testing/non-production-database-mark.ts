import { sql } from "drizzle-orm";
import { db } from "../client";

export const markNonProductionDatabase = async (): Promise<void> => {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS non_production_database ()`);
};

export const unmarkNonProductionDatabase = async (): Promise<void> => {
  await db.execute(sql`DROP TABLE IF EXISTS non_production_database`);
};
