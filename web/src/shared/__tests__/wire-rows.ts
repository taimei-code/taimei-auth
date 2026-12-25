const AT = "2026-01-01T00:00:00.000Z";

export const membershipOnWire = (
  companyId: string,
  name = companyId,
  orgCode = "CORPORATE",
  role = "OWNER",
) => ({
  id: `membership-${companyId}`,
  company_id: companyId,
  company_name: name,
  company_org_code: orgCode,
  role,
  joined_at: AT,
});

export const memberOnWire = (userId: string, name: string, role: string) => ({
  membership_id: `membership-${userId}`,
  user_id: userId,
  user_name: name,
  user_email: `${userId}@example.com`,
  role,
  joined_at: AT,
});

export const invitationOnWire = (id: string, email: string, role = "MEMBER") => ({
  id,
  email,
  role,
  expires_at: "2026-11-10T00:00:00.000Z",
  created_at: "2026-11-09T00:00:00.000Z",
});

export const passkeyOnWire = (
  id: number,
  providerName: string | null = null,
  lastUsedAt: string | null = null,
) => ({
  id: `passkey-${id}`,
  created_at: "2026-03-04T12:00:00.000Z",
  last_used_at: lastUsedAt,
  provider_name: providerName,
});

export const addedCompany = (name: string) => ({
  company: {
    id: "company-new",
    name,
    org_code: "CORPORATE",
    activation_status: "ACTIVE",
    created_at: AT,
  },
  membership: { id: "membership-new", role: "OWNER", company_id: "company-new", joined_at: AT },
});
