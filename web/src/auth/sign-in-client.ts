import {
  type AuthClient,
  type BetterAuthClientOptions,
  createAuthClient,
} from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { Data, Effect, Predicate } from "effect";

import type { SessionExpiry } from "../shared/session-expiry";

type SignInClientOptions = BetterAuthClientOptions & {
  plugins: [ReturnType<typeof magicLinkClient>];
};

const betterAuthClient: AuthClient<SignInClientOptions> = createAuthClient<SignInClientOptions>({
  baseURL: typeof window !== "undefined" ? `${window.location.origin}/api/auth` : "",
  plugins: [magicLinkClient()],
  // oxlint-disable-next-line taimei/no-fetch-in-web -- better-auth の client の通信を呼び出し時の fetch で行い、試験が失敗の応答に差し替えられるようにする
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});

export const signInClient: Pick<
  typeof betterAuthClient,
  "signIn" | "signOut" | "listSessions" | "listAccounts"
> = betterAuthClient;

export class AuthClientFailed extends Data.TaggedError("AuthClientFailed") {}

export type AuthClientAnswer<A> = Readonly<{
  data: A | null;
  error: Readonly<{ status: number }> | null;
}>;

export const askAuthClient =
  <A>(ask: () => Promise<AuthClientAnswer<A>>) =>
  ({ leave }: SessionExpiry["Service"]) =>
    Effect.tryPromise({ try: ask, catch: () => new AuthClientFailed() }).pipe(
      Effect.flatMap(({ data, error }) => {
        if (error?.status === 401) {
          return leave;
        }
        return error === null ? Effect.succeed(data) : Effect.fail(new AuthClientFailed());
      }),
    );

export const readSession = (sessionExpiry: SessionExpiry["Service"]) =>
  askAuthClient(() => betterAuthClient.getSession())(sessionExpiry).pipe(
    Effect.filterOrElse(Predicate.isNotNull, () => sessionExpiry.leave),
  );

export const updateSignedInUser = (
  changes: Parameters<(typeof betterAuthClient)["updateUser"]>[0],
) => askAuthClient(() => betterAuthClient.updateUser(changes));
