import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompany, activeCompanyColumns, deletedCompanyColumns } from "../active-company";
import { db } from "../client";
import { company, type OrgCode } from "../schema";
import type { DbOrTx } from "../transaction";

export const generateCompanyId = (): string => `cmp_${nanoid(24)}`;

export type CompanyRow = typeof company.$inferSelect;
export type { OrgCode };

export async function findCompanyById(
  id: string,
  txOrDb: DbOrTx = db,
): Promise<CompanyRow | undefined> {
  return txOrDb
    .select()
    .from(company)
    .where(eq(company.id, id))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function insertCompany(
  params: { id: string; name: string; orgCode: OrgCode },
  txOrDb: DbOrTx = db,
): Promise<CompanyRow> {
  return txOrDb
    .insert(company)
    .values({
      id: params.id,
      name: params.name,
      orgCode: params.orgCode,
      ...activeCompanyColumns(),
    })
    .returning()
    .then((rows) => {
      const row = rows.at(0);
      if (!row) {
        throw new Error("company INSERT returned no row");
      }
      return row;
    });
}

export async function updateCompany(
  id: string,
  updates: { name: string; orgCode: OrgCode },
  txOrDb: DbOrTx = db,
): Promise<CompanyRow | undefined> {
  return txOrDb
    .update(company)
    .set({ name: updates.name, orgCode: updates.orgCode })
    .where(and(eq(company.id, id), activeCompany))
    .returning()
    .then((rows) => rows.at(0));
}

export async function softDeleteCompany(
  id: string,
  txOrDb: DbOrTx = db,
): Promise<CompanyRow | undefined> {
  return txOrDb
    .update(company)
    .set(deletedCompanyColumns(new Date()))
    .where(and(eq(company.id, id), activeCompany))
    .returning()
    .then((rows) => rows.at(0));
}
