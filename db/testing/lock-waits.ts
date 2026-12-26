import { sql } from "drizzle-orm";
import { db } from "../client";

export const countBackendsWaitingOnLock = async (): Promise<number> =>
  (
    await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND backend_type = 'client backend' AND wait_event_type = 'Lock'
    `)
  ).rows[0]?.n ?? 0;
