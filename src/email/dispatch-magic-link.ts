import { Effect } from "effect";
import { invitationTokenOf, safeParseUrl } from "../invitation/accept-path";
import { roleLabelJa } from "../membership/role-label";
import { CompanyRepo, InvitationRepo, UserRepo } from "../repositories";
import { toDisplayText } from "./sanitize";
import { EmailSender } from "./sender";

export const resolveInvitationEmailContext = Effect.fnUntraced(function* (magicLinkUrl: string) {
  const callbackUrl = safeParseUrl(magicLinkUrl)?.searchParams.get("callbackURL") ?? null;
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
      invitation.invitedByUserId === null
        ? Effect.undefined
        : users.findUserById(invitation.invitedByUserId),
    ] as const,
    { concurrency: "unbounded" },
  );
  if (!company) return null;

  return {
    companyName: toDisplayText(company.name),
    inviter:
      inviter === undefined
        ? null
        : { name: toDisplayText(inviter.name), email: toDisplayText(inviter.email) },
    roleLabel: roleLabelJa(invitation.role),
  };
});

export const dispatchMagicLink = Effect.fnUntraced(function* (email: string, url: string) {
  const sender = yield* EmailSender;
  const invitationContext = yield* resolveInvitationEmailContext(url);
  if (invitationContext) {
    yield* sender.sendInvitation({ inviteeEmail: email, url, ...invitationContext });
    return;
  }
  yield* sender.sendMagicLink(email, url);
});
