import type { OrgCodeSchema } from "@core/company/company-contract";
import type { RoleSchema } from "@core/membership/membership-contract";

type Membership = Readonly<{
  companyId: string;
  companyName: string;
  orgCode: typeof OrgCodeSchema.Type;
  role: typeof RoleSchema.Type;
}>;

export const wireMembershipOf = (membership: Membership) => ({
  id: `membership-${membership.companyId}`,
  company_id: membership.companyId,
  company_name: membership.companyName,
  company_org_code: membership.orgCode,
  role: membership.role,
  joined_at: "2026-01-01T00:00:00.000Z",
});
