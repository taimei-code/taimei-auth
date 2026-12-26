import { Effect } from "effect";

import {
  askAuthClient,
  type AuthClientAnswer,
  type AuthClientFailed,
  signInClient,
} from "../auth/sign-in-client";
import type { SessionExpiry } from "../shared/session-expiry";

const listFrom =
  <A>(list: () => Promise<AuthClientAnswer<ReadonlyArray<A>>>) =>
  (sessionExpiry: SessionExpiry["Service"]): Effect.Effect<ReadonlyArray<A>, AuthClientFailed> =>
    askAuthClient(list)(sessionExpiry).pipe(Effect.map((items) => items ?? []));

export const listSessions = listFrom(() => signInClient.listSessions());

export const listLinkedAccounts = listFrom(() => signInClient.listAccounts());
