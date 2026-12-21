import { CompanyMemberships, type Membership } from "../../foldkit/current-company";

export const currentOf = (
  current: Membership,
  memberships: ReadonlyArray<Membership> = [current],
): CompanyMemberships => CompanyMemberships.Current({ current, memberships });

export const NO_COMPANY = CompanyMemberships.NoCompany();

export const unselectedOf = (memberships: ReadonlyArray<Membership>): CompanyMemberships =>
  CompanyMemberships.Unselected({ memberships });
