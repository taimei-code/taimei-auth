import {
  type AuthClient,
  type BetterAuthClientOptions,
  createAuthClient,
} from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { Effect, Option } from "effect";

type SignInClientOptions = BetterAuthClientOptions & {
  plugins: [ReturnType<typeof magicLinkClient>];
};

export const signInClient: AuthClient<SignInClientOptions> = createAuthClient<SignInClientOptions>({
  baseURL: typeof window !== "undefined" ? `${window.location.origin}/api/auth` : "",
  plugins: [magicLinkClient()],
  // oxlint-disable-next-line taimei/no-fetch-in-web -- better-auth の client の通信を呼び出し時の fetch で行い、試験が失敗の応答に差し替えられるようにする
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});

export const readSession = Effect.tryPromise(() => signInClient.getSession());

export const checkSession = readSession.pipe(Effect.map(({ data }) => Boolean(data?.session)));

export const readSignedInUserId = readSession.pipe(
  Effect.map(({ data }) => Option.fromNullishOr(data?.user.id)),
);
