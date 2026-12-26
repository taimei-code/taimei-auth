import { sql } from "drizzle-orm";
import { db } from "../client";
import { withDatabaseName } from "./local-database";

export const createTemporaryDatabase = async (url: string, name: string, template?: string) => {
  const copied = template === undefined ? sql`` : sql` TEMPLATE ${sql.identifier(template)}`;
  await db.execute(sql`CREATE DATABASE ${sql.identifier(name)}${copied}`);
  return {
    url: withDatabaseName(url, name),
    drop: () => db.execute(sql`DROP DATABASE ${sql.identifier(name)} WITH (FORCE)`),
  };
};

export const withTemporaryDatabase = async (
  name: string,
  use: () => Promise<void>,
): Promise<void> => {
  const database = await createTemporaryDatabase("postgres://localhost/postgres", name);
  try {
    await use();
  } finally {
    await database.drop();
  }
};
