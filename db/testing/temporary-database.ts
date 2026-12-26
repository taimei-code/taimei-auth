import { sql } from "drizzle-orm";
import { db } from "../client";

export const withTemporaryDatabase = async (
  name: string,
  use: () => Promise<void>,
): Promise<void> => {
  await db.execute(sql`CREATE DATABASE ${sql.identifier(name)}`);
  try {
    await use();
  } finally {
    await db.execute(sql`DROP DATABASE ${sql.identifier(name)} WITH (FORCE)`);
  }
};
