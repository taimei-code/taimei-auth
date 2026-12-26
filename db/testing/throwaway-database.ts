import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { requireLocalDatabase, withDatabaseName } from "./local-database";

export const createThrowawayDatabase = async (serverUrl: string) => {
  requireLocalDatabase(serverUrl);
  const name = `e2e_${randomUUID().replaceAll("-", "")}`;
  await db.execute(sql.raw(`CREATE DATABASE ${name}`));
  return {
    name,
    url: withDatabaseName(serverUrl, name),
    drop: async () => {
      await db.execute(sql.raw(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    },
  };
};
