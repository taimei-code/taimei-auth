import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompany, activeCompanyColumns, deletedCompanyColumns } from "../active-company";
import { db } from "../client";
import { company, membership, type OrgCode } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";

export const generateCompanyId = (): string => `cmp_${nanoid(24)}`;

export type CompanyRow = typeof company.$inferSelect;
export type { OrgCode };

export const findCompanyById = async (id: string, txOrDb: DbOrTx = db) =>
  txOrDb.select().from(company).where(eq(company.id, id)).limit(1).then(firstRow);

export const lockCompanyById = async (tx: DbTx, id: string) =>
  tx.select().from(company).where(eq(company.id, id)).for("no key update").then(firstRow);

export const lockActiveCompanyById = async (tx: DbTx, id: string) =>
  tx
    .select()
    .from(company)
    .where(and(eq(company.id, id), activeCompany))
    .for("no key update")
    .then(firstRow);

export async function lockCompaniesOfUser(tx: DbTx, userId: string): Promise<void> {
  const joined = tx
    .select({ companyId: membership.companyId })
    .from(membership)
    .where(eq(membership.userId, userId));
  await tx
    .select({ id: company.id })
    .from(company)
    .where(inArray(company.id, joined))
    .orderBy(company.id)
    .for("no key update");
}

export const insertCompany = async (
  params: { id: string; name: string; orgCode: OrgCode },
  txOrDb: DbOrTx = db,
) =>
  txOrDb
    .insert(company)
    .values({ ...params, ...activeCompanyColumns() })
    .returning()
    .then((rows) => insertedRow(rows, "company"));

export const updateCompany = async (
  id: string,
  updates: { name: string; orgCode: OrgCode },
  txOrDb: DbOrTx = db,
) =>
  txOrDb
    .update(company)
    .set({ name: updates.name, orgCode: updates.orgCode })
    .where(and(eq(company.id, id), activeCompany))
    .returning()
    .then(firstRow);

export const softDeleteCompany = async (id: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .update(company)
    .set(deletedCompanyColumns(new Date()))
    .where(and(eq(company.id, id), activeCompany))
    .returning()
    .then(firstRow);
