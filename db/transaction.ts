import { db } from "./client";

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = typeof db | DbTx;

export function runInTransaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}

export const firstRow = <Row>(rows: Row[]): Row | undefined => rows.at(0);

export function insertedRow<Row>(rows: Row[], table: string): Row {
  const row = firstRow(rows);
  if (!row) throw new Error(`${table} INSERT returned no row`);
  return row;
}
