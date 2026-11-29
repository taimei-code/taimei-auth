import { Effect } from "effect";
import { UserRepo } from "../account/ports";
import { CompanyRepo } from "../company/ports";
import { toDisplayText } from "../email/sanitize";
import type { InvitationEmailParams } from "../email/send-invitation";
import { roleLabelJa } from "../membership/role-label";
import { invitationTokenOf, safeParseUrl } from "./accept-path";
import { InvitationRepo } from "./ports";

type InvitationEmailContext = Omit<InvitationEmailParams, "inviteeEmail" | "url">;

export const resolveInvitationEmailContext = Effect.fnUntraced(function* (magicLinkUrl: string) {
  const callbackUrl = callbackUrlOf(magicLinkUrl);
  const token = callbackUrl === null ? null : invitationTokenOf(callbackUrl);
  if (!token) return null;

  const invitations = yield* InvitationRepo;
  const invitation = yield* invitations.findInvitationByToken(token);
  if (!invitation) return null;

  const companies = yield* CompanyRepo;
  const users = yield* UserRepo;
  const [company, inviter] = yield* Effect.all(
    [
      companies.findCompanyById(invitation.companyId),
      users.findUserById(invitation.invitedByUserId),
    ] as const,
    { concurrency: "unbounded" },
  );
  if (!company) return null;

  return {
    companyName: toDisplayText(company.name),
    inviterName: toDisplayText(inviter?.name ?? ""),
    inviterEmail: toDisplayText(inviter?.email ?? ""),
    roleLabel: roleLabelJa(invitation.role),
  } satisfies InvitationEmailContext;
});

const callbackUrlOf = (magicLinkUrl: string): string | null =>
  safeParseUrl(magicLinkUrl)?.searchParams.get("callbackURL") ?? null;
