import { Effect } from "effect";
import type { UserRow } from "@/db/repositories/user";
import { UserRepo } from "./account/ports";
import type { Session } from "./auth";
import { AuthApi } from "./auth-service";
import type { AuthApiError, DbError } from "./errors";
import { captureCauseAs, type SentryService } from "./sentry";

type SessionStatus =
  | { readonly _tag: "NoSession" }
  | { readonly _tag: "UserDeleted" }
  | { readonly _tag: "Active"; readonly session: Session; readonly user: UserRow };

export const checkSession = Effect.fnUntraced(function* (
  headers: Headers,
): Effect.fn.Return<SessionStatus, AuthApiError | DbError, AuthApi | UserRepo> {
  const session = yield* AuthApi.use((authApi) => authApi.getSession(headers));
  if (!session?.session || !session.user?.id) return { _tag: "NoSession" };
  const user = yield* UserRepo.use((users) => users.findUserById(session.user.id));
  return user ? { _tag: "Active", session, user } : { _tag: "UserDeleted" };
});

type SessionRejection = "SESSION_NOT_FOUND" | "USER_DELETED" | "REVISION_OUTDATED";

type VerifiedSession =
  | { readonly _tag: "Verified"; readonly user: UserRow; readonly session: Session["session"] }
  | { readonly _tag: "Rejected"; readonly reason: SessionRejection };

export const verifiedSessionOf = Effect.fnUntraced(function* (
  headers: Headers,
  handler: string,
): Effect.fn.Return<VerifiedSession, AuthApiError | DbError, AuthApi | UserRepo | SentryService> {
  const status = yield* checkSession(headers);
  if (status._tag === "NoSession") return { _tag: "Rejected", reason: "SESSION_NOT_FOUND" };
  if (status._tag === "UserDeleted") return { _tag: "Rejected", reason: "USER_DELETED" };

  const { session, user } = status;
  const cachedRevision: number | undefined = session.user.revision;
  if (cachedRevision !== undefined && user.revision !== cachedRevision) {
    yield* AuthApi.use((authApi) => authApi.signOut(headers)).pipe(
      Effect.asVoid,
      Effect.catch(captureCauseAs(undefined, { tags: { handler } })),
    );
    return { _tag: "Rejected", reason: "REVISION_OUTDATED" };
  }

  return { _tag: "Verified", user, session: session.session };
});
