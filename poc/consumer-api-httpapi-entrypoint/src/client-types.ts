import type { Effect, Schema } from "effect";
import type { HttpClientError } from "effect/http";
import type { HttpApiClient } from "effect/http-api";
import type { ConsumerApi, NotSignedIn } from "./contract";

type Client = HttpApiClient.ForApi<typeof ConsumerApi>;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Undeclared = HttpClientError.HttpClientError | Schema.SchemaError;

type SessionFailure = Effect.Error<ReturnType<Client["consumer"]["session"]>>;
type MembershipFailure = Effect.Error<ReturnType<Client["consumer"]["checkMemberships"]>>;

export const sessionFailsWithNotSignedInOrUndeclared: Same<
  SessionFailure,
  NotSignedIn | Undeclared
> = true;

export const declaredSessionFailureIsOnlyNotSignedIn: Same<
  Exclude<SessionFailure, Undeclared>,
  NotSignedIn
> = true;

export const checkMembershipsDeclaresNoFailure: Same<MembershipFailure, Undeclared> = true;
