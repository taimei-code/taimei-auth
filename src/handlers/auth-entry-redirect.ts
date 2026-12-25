import { buildCompanySignupUrl } from "@taimei-code/auth-client";
import { sessionCookieOf } from "../session-cookie";
import { Effect, Option, Schema } from "effect";
import type { Context, Next } from "hono";

import { acceptInvitationPath } from "../invitation/accept-path";
import { MembershipRepo } from "../repositories";
import { captureCauseAs } from "../sentry";
import { checkSession } from "../session-check";
import { purposeOf, SignInParams } from "../sign-in-params";
import { CONTINUE, respondWith, runMiddleware } from "./run-route";

const AUTH_ENTRY_PATHS = new Set(["/auth/", "/auth/signup"]);
const decodeSignInParams = Schema.decodeUnknownOption(SignInParams);

export const authEntryRedirect = (c: Context, next: Next) => {
  const headers = c.req.raw.headers;
  if (!AUTH_ENTRY_PATHS.has(c.req.path) || !sessionCookieOf(headers)) return next();
  return runMiddleware(c, next, authEntryRedirectProgram(c));
};

const authEntryRedirectProgram = Effect.fnUntraced(
  function* (c: Context) {
    const headers = c.req.raw.headers;
    const requestUrl = new URL(c.req.url);
    const params = decodeSignInParams(Object.fromEntries(requestUrl.searchParams));
    if (Option.isNone(params)) return CONTINUE;
    const purpose = purposeOf(params.value);

    const status = yield* checkSession(headers);
    if (status._tag !== "Active") return CONTINUE;

    if (purpose.type === "AcceptingInvitation") {
      return respondWith(
        c.redirect(
          acceptInvitationPath({
            invitation_token: purpose.invitation_token,
            target: purpose.target,
          }),
        ),
      );
    }

    const activeMembershipCount = yield* MembershipRepo.use((repo) =>
      repo.countActiveMembershipsByUserId(status.user.id),
    );
    if (activeMembershipCount === 0) {
      const { pathname, search } = new URL(
        buildCompanySignupUrl({
          authBaseUrl: requestUrl.origin,
          service: purpose.target.service_name,
          returnTo: purpose.target.redirect_url,
        }),
      );
      return respondWith(c.redirect(pathname + search));
    }

    return respondWith(c.redirect(purpose.target.redirect_url));
  },
  Effect.catchTag(
    ["AuthApiError", "DbError"],
    captureCauseAs(CONTINUE, { tags: { handler: "authEntryRedirect" } }),
  ),
);
