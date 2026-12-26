import { sql } from "drizzle-orm";
import { db } from "../client";

export const createTemporaryDatabase = async (name: string, copiedFrom?: string) => {
  const template = copiedFrom === undefined ? sql`` : sql` TEMPLATE ${sql.identifier(copiedFrom)}`;
  await db.execute(sql`CREATE DATABASE ${sql.identifier(name)}${template}`);
  return { drop: () => db.execute(sql`DROP DATABASE ${sql.identifier(name)} WITH (FORCE)`) };
};

export const withTemporaryDatabase = async (
  name: string,
  use: () => Promise<void>,
): Promise<void> => {
  const database = await createTemporaryDatabase(name);
  try {
    await use();
  } finally {
    await database.drop();
  }
};
