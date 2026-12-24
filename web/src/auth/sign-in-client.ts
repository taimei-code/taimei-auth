import { Unauthorized } from "@core/failures";
import {
  type AuthClient,
  type BetterAuthClientOptions,
  createAuthClient,
} from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { Data, Effect } from "effect";

type SignInClientOptions = BetterAuthClientOptions & {
  plugins: [ReturnType<typeof magicLinkClient>];
};

const betterAuthClient: AuthClient<SignInClientOptions> = createAuthClient<SignInClientOptions>({
  baseURL: typeof window !== "undefined" ? `${window.location.origin}/api/auth` : "",
  plugins: [magicLinkClient()],
  // oxlint-disable-next-line taimei/no-fetch-in-web -- better-auth の client の通信を呼び出し時の fetch で行い、試験が失敗の応答に差し替えられるようにする
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});

export const signInClient: Omit<typeof betterAuthClient, "updateUser"> = betterAuthClient;

export const readSession = Effect.tryPromise(() => signInClient.getSession());

export const checkSession = readSession.pipe(Effect.map(({ data }) => Boolean(data?.session)));

class UserNotUpdated extends Data.TaggedError("UserNotUpdated") {}

const updateFailureOf = ({ status }: Readonly<{ status: number }>) =>
  status === 401 ? new Unauthorized() : new UserNotUpdated();

export const updateSignedInUser = (
  changes: Parameters<(typeof betterAuthClient)["updateUser"]>[0],
) =>
  Effect.tryPromise({
    try: () => betterAuthClient.updateUser(changes),
    catch: () => new UserNotUpdated(),
  }).pipe(
    Effect.flatMap(({ error }) =>
      error === null ? Effect.void : Effect.fail(updateFailureOf(error)),
    ),
  );
