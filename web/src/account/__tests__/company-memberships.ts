import { CompanyMemberships, type Membership } from "../current-company";

export const COMPANY_A = {
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const satisfies Membership;

export const COMPANY_B = {
  ...COMPANY_A,
  companyId: "company-b",
  companyName: "事業所B",
} as const satisfies Membership;

export const wireMembershipOf = (membership: Membership) => ({
  id: `membership-${membership.companyId}`,
  company_id: membership.companyId,
  company_name: membership.companyName,
  company_org_code: membership.orgCode,
  role: membership.role,
  joined_at: "2026-01-01T00:00:00.000Z",
});

export const currentOf = (
  current: Membership,
  memberships: ReadonlyArray<Membership> = [current],
): CompanyMemberships => CompanyMemberships.Current({ current, memberships });

export const NO_COMPANY = CompanyMemberships.NoCompany();

export const unselectedOf = (memberships: ReadonlyArray<Membership>): CompanyMemberships =>
  CompanyMemberships.Unselected({ memberships });
