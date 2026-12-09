import { Clock, Effect } from "effect";
import { MAGIC_LINK_EXPIRES_IN_SECONDS } from "@taimei-code/auth-client";
import { verifiedSessionOf } from "../session-check";
import { currentCompanyMembersOf } from "./current-company";

export const consumerSessionOf = Effect.fnUntraced(function* (headers: Headers) {
  const verified = yield* verifiedSessionOf(headers, "consumerApi.session");
  if (verified._tag === "Rejected") return { _tag: "NotSignedIn" as const };

  const { user, session } = verified;
  const seen = yield* currentCompanyMembersOf(user);
  const now = yield* Clock.currentTimeMillis;
  return {
    _tag: "SignedIn" as const,
    user,
    session,
    currentCompany: seen?.current,
    members: seen?.members ?? [],
    justSignedUp: now - user.createdAt.getTime() < MAGIC_LINK_EXPIRES_IN_SECONDS * 1000,
  };
});
