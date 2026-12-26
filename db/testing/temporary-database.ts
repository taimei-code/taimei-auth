import { sql } from "drizzle-orm";
import { db } from "../client";
import { withDatabaseName } from "./local-database";

export const createTemporaryDatabase = async (url: string, name: string, template?: string) => {
  const copiedFrom = template === undefined ? sql`` : sql` TEMPLATE ${sql.identifier(template)}`;
  await db.execute(sql`CREATE DATABASE ${sql.identifier(name)}${copiedFrom}`);
  return {
    url: withDatabaseName(url, name),
    drop: () => db.execute(sql`DROP DATABASE ${sql.identifier(name)} WITH (FORCE)`),
  };
};
