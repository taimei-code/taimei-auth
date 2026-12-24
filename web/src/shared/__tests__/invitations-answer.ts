import { HtmlLocator } from "effect/ui/html/testing";

export const INVITE_REGION = HtmlLocator.role("region", { name: "メンバーを招待" });

export const invitationsPathOf = (companyId: string) =>
  `/api/account/companies/${companyId}/invitations`;

export const invitationOnWire = (id: string, email: string) => ({
  id,
  email,
  role: "MEMBER",
  expires_at: "2026-11-10T00:00:00.000Z",
  created_at: "2026-11-09T00:00:00.000Z",
});

export const invitationsAnswer = (
  ...invitations: ReadonlyArray<ReturnType<typeof invitationOnWire>>
) => ({ invitations });

export const createdOnWire = (email: string) => ({
  invitation: {
    id: "invitation-new",
    email,
    role: "MEMBER",
    expires_at: "2026-11-10T00:00:00.000Z",
  },
  reused: false,
});
