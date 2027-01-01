import { and, eq, inArray, type SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompany, activeCompanyColumns, deletedCompanyColumns } from "../active-company";
import { db } from "../client";
import { company, membership, type OrgCode } from "../schema";
import { type DbTx, firstRow, insertedRow } from "../transaction";

export const generateCompanyId = (): string => `cmp_${nanoid(24)}`;

export type CompanyRow = typeof company.$inferSelect;
export type { OrgCode };

declare const lockedByRepository: unique symbol;
type Locked<T> = T & { readonly [lockedByRepository]: T };
export type LockedCompany = Locked<{ readonly tx: DbTx; readonly row: CompanyRow }>;
export type LockedActiveCompany = LockedCompany & {
  readonly row: Pick<ReturnType<typeof activeCompanyColumns>, "activationStatus">;
};

export const findCompanyById = async (id: string) =>
  db.select().from(company).where(eq(company.id, id)).limit(1).then(firstRow);

const lockCompanyWhere = async <L extends LockedCompany>(
  tx: DbTx,
  condition: SQL | undefined,
): Promise<L | undefined> => {
  const row = await tx.select().from(company).where(condition).for("no key update").then(firstRow);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- LockedCompany の印は、事業所の行の lock を取った後にだけ付ける
  return row && ({ tx, row } as L);
};

export const lockCompanyById = async (tx: DbTx, id: string) =>
  lockCompanyWhere<LockedCompany>(tx, eq(company.id, id));

export const lockActiveCompanyById = async (tx: DbTx, id: string) =>
  lockCompanyWhere<LockedActiveCompany>(tx, and(eq(company.id, id), activeCompany));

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
  tx: DbTx,
  params: { id: string; name: string; orgCode: OrgCode },
) =>
  tx
    .insert(company)
    .values({ ...params, ...activeCompanyColumns() })
    .returning()
    .then((rows) => insertedRow(rows, "company"));

export const updateCompany = async (
  locked: LockedCompany,
  updates: { name: string; orgCode: OrgCode },
) =>
  locked.tx
    .update(company)
    .set({ name: updates.name, orgCode: updates.orgCode })
    .where(and(eq(company.id, locked.row.id), activeCompany))
    .returning()
    .then(firstRow);

export const softDeleteCompany = async (locked: LockedCompany) =>
  locked.tx
    .update(company)
    .set(deletedCompanyColumns(new Date()))
    .where(and(eq(company.id, locked.row.id), activeCompany))
    .returning()
    .then(firstRow);
