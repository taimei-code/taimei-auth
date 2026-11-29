import { and, eq } from "drizzle-orm";
import { company, membership } from "./schema";

export const activeCompanyColumns = () =>
  ({ activationStatus: "ACTIVE", deletedAt: null }) as const;

export const deletedCompanyColumns = (now: Date) =>
  ({ activationStatus: "DELETED", deletedAt: now }) as const;

export const activeCompany = eq(company.activationStatus, "ACTIVE");

export const activeCompanyOfMembership = and(eq(company.id, membership.companyId), activeCompany);
