import type { CompanyRow } from "@/db/repositories/company";

export const isActiveCompany = (company: Pick<CompanyRow, "activationStatus">): boolean =>
  company.activationStatus === "ACTIVE";
