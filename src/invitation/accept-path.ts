import { Effect, Schema } from "effect";
import type { RedirectTarget } from "../sign-in-params";

const IgnoredIfNotString = Schema.optional(
  Schema.UndefinedOr(Schema.String).pipe(Schema.catchDecoding(() => Effect.succeedSome(undefined))),
);

export const RedirectTargetSearch = Schema.Struct({
  service_name: IgnoredIfNotString,
  redirect_url: IgnoredIfNotString,
});

export type RedirectTargetSearch = typeof RedirectTargetSearch.Type;

export const AcceptInvitationSearch = Schema.Struct({
  ...RedirectTargetSearch.fields,
  invitation_token: IgnoredIfNotString,
});

const ACCEPT_INVITATION_ROUTE = "/signup/accept-invitation";
const ACCEPT_INVITATION_PATH = `/auth${ACCEPT_INVITATION_ROUTE}` as const;

export const acceptInvitationPath = ({
  invitation_token,
  target,
}: Readonly<{
  invitation_token: string;
  target: RedirectTarget | undefined;
}>): `/auth/${string}` => {
  const search = {
    invitation_token,
    ...target,
  } satisfies typeof AcceptInvitationSearch.Encoded;
  return `${ACCEPT_INVITATION_PATH}?${new URLSearchParams(search)}`;
};

const RELATIVE_URL_BASE = "http://localhost";

export const safeParseUrl = (value: string): URL | null =>
  URL.canParse(value, RELATIVE_URL_BASE) ? new URL(value, RELATIVE_URL_BASE) : null;

export const invitationTokenOf = (callbackUrl: string): string | null => {
  const parsed = safeParseUrl(callbackUrl);
  if (!parsed) return null;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.searchParams.get("invitation_token");
};
