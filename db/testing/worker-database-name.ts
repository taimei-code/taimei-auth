export const WORKER_DATABASE_PREFIX_ENV = "TAIMEI_AUTH_TEST_DATABASE_PREFIX";

export const workerDatabaseName = (prefix: string, worker: number | string): string =>
  `${prefix}_w${worker}`;
