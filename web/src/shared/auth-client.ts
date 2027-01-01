import { createAuthClient } from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { Context, Data, Effect } from "effect";

import { type RequestRules, RESPONSE_LIMIT } from "./request-rules";
import type { SessionExpiry } from "./session-expiry";
import type { TransportOutcome } from "./spa-contract-failure";

export class AuthClientFailed extends Data.TaggedError("AuthClientFailed")<{
  readonly outcome: TransportOutcome;
}> {}

export class SignInRefused extends Data.TaggedError("SignInRefused")<{
  readonly message: string;
}> {}

type SignedInUser = Readonly<{
  id: string;
  name: string;
  email: string;
  image?: string | null | undefined;
}>;

type ListedSession = Readonly<{
  id: string;
  userAgent?: string | null | undefined;
  ipAddress?: string | null | undefined;
  expiresAt: Date;
}>;

type LinkedAccount = Readonly<{ id: string; providerId: string; accountId: string }>;

type Asked<A> = Effect.Effect<A, AuthClientFailed>;

export type SignInStarted = Effect.Effect<void, AuthClientFailed | SignInRefused>;

export class AuthClient extends Context.Service<
  AuthClient,
  {
    readonly signedInUser: Asked<SignedInUser>;
    readonly sessions: Asked<ReadonlyArray<ListedSession>>;
    readonly linkedAccounts: Asked<ReadonlyArray<LinkedAccount>>;
    readonly updateUser: (changes: Readonly<{ name: string } | { image: string }>) => Asked<void>;
    readonly signOut: Asked<void>;
    readonly sendMagicLink: (
      mail: Readonly<{ email: string; callbackURL: string; name?: string }>,
    ) => SignInStarted;
    readonly startGitHubSignIn: (callbackURL: string) => SignInStarted;
  }
>()("shared/AuthClient") {}

type Answer<A> = Readonly<{
  data: A | null;
  error: Readonly<{ status: number; message?: string | undefined }> | null;
}>;

const unexpected = () => new AuthClientFailed({ outcome: "Unexpected" });

const answerWithinLimit = <A>(ask: (signal: AbortSignal) => Promise<Answer<A>>) =>
  Effect.tryPromise({ try: ask, catch: unexpected }).pipe(
    Effect.timeoutOrElse({
      duration: RESPONSE_LIMIT,
      orElse: () => Effect.fail(new AuthClientFailed({ outcome: "TimedOut" })),
    }),
  );

const dataOf = <A>({ data, error }: Answer<A>) =>
  error === null ? Effect.succeed(data) : Effect.fail(unexpected());

const refusedOrFailed = ({ error }: Answer<unknown>): SignInStarted => {
  if (error === null) {
    return Effect.void;
  }
  return Effect.fail(
    error.message === undefined ? unexpected() : new SignInRefused({ message: error.message }),
  );
};

export const authRequests = ({
  baseUrl,
  send,
  rules,
  sessionExpiry: { leave },
}: Readonly<{
  baseUrl: string;
  send: typeof globalThis.fetch;
  rules: RequestRules;
  sessionExpiry: SessionExpiry["Service"];
}>): AuthClient["Service"] => {
  const clientAbortedBy = (signal: AbortSignal) =>
    createAuthClient({
      baseURL: `${baseUrl}/api/auth`,
      plugins: [magicLinkClient()],
      fetchOptions: { signal, customFetchImpl: (input, init) => send(input, init) },
    });
  type Ask<A> = (client: ReturnType<typeof clientAbortedBy>) => Promise<Answer<A>>;
  const answerTo = <A>(ask: Ask<A>) => answerWithinLimit((signal) => ask(clientAbortedBy(signal)));
  const leavingIfExpired = <A>(answer: Answer<A>) =>
    answer.error?.status === 401 ? leave : dataOf(answer);
  const read = <A>(ask: Ask<A>) => Effect.flatMap(rules.read(answerTo(ask)), leavingIfExpired);
  const change = <A, B, E>(ask: Ask<A>, settle: (answer: Answer<A>) => Effect.Effect<B, E>) =>
    rules.change(answerTo(ask)).pipe(Effect.flatMap(settle), Effect.asVoid);
  return {
    signedInUser: read((client) => client.getSession()).pipe(
      Effect.flatMap((session) => (session === null ? leave : Effect.succeed(session.user))),
    ),
    sessions: read((client) => client.listSessions()).pipe(
      Effect.map((sessions) => sessions ?? []),
    ),
    linkedAccounts: read((client) => client.listAccounts()).pipe(
      Effect.map((accounts) => accounts ?? []),
    ),
    updateUser: (changes) => change((client) => client.updateUser(changes), leavingIfExpired),
    signOut: change((client) => client.signOut(), dataOf),
    sendMagicLink: (mail) => change((client) => client.signIn.magicLink(mail), refusedOrFailed),
    startGitHubSignIn: (callbackURL) =>
      change(
        (client) => client.signIn.social({ provider: "github", callbackURL }),
        refusedOrFailed,
      ),
  };
};
