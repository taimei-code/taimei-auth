import { MAGIC_LINK_EXPIRES_IN_SECONDS } from "@taimei-code/auth-client";
import { NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Clock, Effect } from "effect";
import type { CurrentCompany, MemberRow } from "@/db/repositories/membership";
import type { UserRow } from "@/db/repositories/user";
import type { UserRepo } from "../account/ports";
import type { AuthApi } from "../auth-service";
import type { AuthApiError, DbError } from "../errors";
import type { SentryService } from "../sentry";
import { verifiedSessionOf } from "../session-check";
import { currentCompanyMembersOf } from "./current-company";
import type { MembershipRepo } from "./ports";

type ConsumerSession = {
  readonly user: UserRow;
  readonly currentCompany: CurrentCompany | undefined;
  readonly members: readonly MemberRow[];
  readonly justSignedUp: boolean;
};

export const consumerSessionOf = Effect.fnUntraced(function* (
  headers: Headers,
): Effect.fn.Return<
  ConsumerSession,
  NotSignedIn | AuthApiError | DbError,
  AuthApi | UserRepo | MembershipRepo | SentryService
> {
  const verified = yield* verifiedSessionOf(headers, "consumerApiSession");
  if (verified._tag === "Rejected") return yield* new NotSignedIn();

  const { user } = verified;
  const seen = yield* currentCompanyMembersOf(user);
  const now = yield* Clock.currentTimeMillis;
  return {
    user,
    currentCompany: seen?.current,
    members: seen?.members ?? [],
    justSignedUp: now - user.createdAt.getTime() < MAGIC_LINK_EXPIRES_IN_SECONDS * 1000,
  };
});
