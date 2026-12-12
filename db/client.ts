import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;

const requestPoolStore = new AsyncLocalStorage<Pool>();
let singletonPool: Pool | undefined;

function requireCurrentPool(): Pool {
  const pool = requestPoolStore.getStore() ?? singletonPool;
  if (!pool) {
    throw new Error(
      "DB pool is not initialized: set DATABASE_URL (Bun/Node) or call runWithRequestPool() (Workers) first",
    );
  }
  return pool;
}

const routedQuery = (...args: Parameters<Pool["query"]>) => requireCurrentPool().query(...args);
const routedConnect = (...args: Parameters<Pool["connect"]>) =>
  requireCurrentPool().connect(...args);

class RoutingPool extends Pool {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Pool.query の 7 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない
  override query = routedQuery as Pool["query"];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Pool.connect の 2 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない
  override connect = routedConnect as Pool["connect"];
}

export const db: Db = drizzle(new RoutingPool(), { schema });

function initDb(connectionString: string): void {
  if (singletonPool) return;
  singletonPool = new Pool({ connectionString });
}

const WORKERS_CONCURRENT_CONNECTION_LIMIT = 5;

export function runWithRequestPool<T>(connectionString: string, fn: (pool: Pool) => T): T {
  const pool = new Pool({ connectionString, max: WORKERS_CONCURRENT_CONNECTION_LIMIT });
  return requestPoolStore.run(pool, () => fn(pool));
}

if (typeof process !== "undefined" && process.env?.DATABASE_URL) {
  initDb(process.env.DATABASE_URL);
}
