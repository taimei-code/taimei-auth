import type { BetterAuthPlugin } from "better-auth";
import { Match } from "effect";
import { createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { mfaChallengeSwitchFromEnv } from "../mfa/kill-switch";
import type { AppRuntime } from "../runtime";
import {
  type ChallengeDecision,
  decideWhenRuntimeUnavailable,
  enforceChallenge,
  MFA_CHALLENGE_PAGE,
} from "./mfa-challenge";
import { isPrimaryAuthRoute, parsePrimaryAuthRoute } from "./primary-auth-routes";
import { observeSignInProgram } from "./sign-in-observer";

const afterPrimaryAuth = (runtime: AppRuntime) =>
  createAuthMiddleware(async (ctx) => {
    const issued = ctx.context.newSession;
    if (!issued) return;
    const route = parsePrimaryAuthRoute(ctx.path, ctx.params);
    const killSwitch = mfaChallengeSwitchFromEnv();

    let decision: ChallengeDecision;
    try {
      decision = await runtime.runPromise(
        enforceChallenge({
          userId: issued.user.id,
          sessionToken: issued.session.token,
          route,
          location: ctx.context.responseHeaders?.get("location"),
          killSwitch,
        }),
      );
    } catch (error) {
      console.error("[mfa-challenge] runtime unavailable", error);
      decision = decideWhenRuntimeUnavailable(killSwitch);
    }
    if (decision._tag === "Pass") {
      await runtime.runPromise(
        observeSignInProgram({ user: issued.user, route, headers: ctx.headers }),
      );
      return;
    }

    deleteSessionCookie(ctx, true);
    ctx.context.setNewSession(null);
    Match.valueTags(decision, {
      Challenge: ({ cookie }) => ctx.setCookie(cookie.name, cookie.value, cookie.attributes),
      Refuse: () => undefined,
    });
    throw ctx.redirect(new URL(MFA_CHALLENGE_PAGE, ctx.context.baseURL).toString());
  });

export const primaryAuth = (runtime: AppRuntime): BetterAuthPlugin => ({
  id: "primary-auth",
  hooks: {
    after: [{ matcher: (ctx) => isPrimaryAuthRoute(ctx.path), handler: afterPrimaryAuth(runtime) }],
  },
});
