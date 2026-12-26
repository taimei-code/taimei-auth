import { withDatabaseName } from "../../db/testing/local-database";
import {
  WORKER_DATABASE_PREFIX_ENV,
  workerDatabaseName,
} from "../../db/testing/worker-database-name";

const worker = process.env.BUN_TEST_WORKER_ID;

if (worker !== undefined) {
  const url = process.env.DATABASE_URL;
  const prefix = process.env[WORKER_DATABASE_PREFIX_ENV];
  if (url === undefined || prefix === undefined) {
    throw new Error("worker を分けて流す時は bun run test で起動する (worker ごとの DB を作る)");
  }
  process.env.DATABASE_URL = withDatabaseName(url, workerDatabaseName(prefix, worker));
}
