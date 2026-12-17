import { NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Effect } from "effect";
import type { UserRow } from "@/db/repositories/user";
import { UserRepo } from "./account/ports";
import type { Session } from "./auth";
import { AuthApi } from "./auth-service";
import type { AuthApiError, DbError } from "./errors";
import { captureCause, type SentryService } from "./sentry";

type SessionStatus =
  | { readonly _tag: "NoSession" }
  | { readonly _tag: "UserDeleted" }
  | { readonly _tag: "Active"; readonly session: Session; readonly user: UserRow };

export const checkSession = Effect.fnUntraced(function* (
  headers: Headers,
): Effect.fn.Return<SessionStatus, AuthApiError | DbError, AuthApi | UserRepo> {
  const session = yield* AuthApi.use((authApi) => authApi.getSession(headers));
  if (!session) return { _tag: "NoSession" };
  const user = yield* UserRepo.use((users) => users.findUserById(session.user.id));
  return user ? { _tag: "Active", session, user } : { _tag: "UserDeleted" };
});

export const verifiedUserOf = Effect.fnUntraced(function* (
  headers: Headers,
): Effect.fn.Return<
  UserRow,
  NotSignedIn | AuthApiError | DbError,
  AuthApi | UserRepo | SentryService
> {
  const status = yield* checkSession(headers);
  if (status._tag !== "Active") return yield* new NotSignedIn();

  const { session, user } = status;
  if (user.revision !== session.user.revision) {
    yield* AuthApi.use((authApi) => authApi.signOut(headers)).pipe(
      Effect.catch(captureCause({ tags: { handler: "consumerApiSession" } })),
    );
    return yield* new NotSignedIn();
  }

  return user;
});
