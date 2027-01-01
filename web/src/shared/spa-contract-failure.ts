import { Cause, Effect, Schema } from "effect";
import { HttpClientError } from "effect/http";

import { AuthClientFailed } from "./auth-client";
import type { TransportFailure } from "./spa-http-client";

const TIMED_OUT = "TimedOut";
const UNEXPECTED = "Unexpected";
type Unexpected = typeof UNEXPECTED;
const TRANSPORT_OUTCOMES = [TIMED_OUT, UNEXPECTED] as const;
export type TransportOutcome = (typeof TRANSPORT_OUTCOMES)[number];
const isTransportOutcome = (failure: string): boolean =>
  TRANSPORT_OUTCOMES.some((outcome) => outcome === failure);

const TRANSPORT_FAILURES = {
  AuthClientFailed: UNEXPECTED,
  HttpClientError: UNEXPECTED,
  SchemaError: UNEXPECTED,
} as const satisfies Record<TransportFailure["_tag"], Unexpected>;
type TransportFailureTag = keyof typeof TRANSPORT_FAILURES;

type Tagged = { readonly _tag: string };

type Settled<E extends Tagged, Tag extends string> = Extract<
  E,
  { readonly _tag: Tag | TransportFailureTag }
>;

const LEFT_BY_CLIENT = { Unauthorized: UNEXPECTED } as const;
type LeftByClientTag = keyof typeof LEFT_BY_CLIENT;

type DeclaredBy<E extends Tagged> = Exclude<E["_tag"], TransportFailureTag | LeftByClientTag>;

const isResponseTimeout = (error: unknown): boolean =>
  error instanceof AuthClientFailed
    ? error.outcome === TIMED_OUT
    : HttpClientError.isHttpClientError(error) && Cause.isTimeoutError(error.cause);

export const contractFailure = <const Distinguished extends ReadonlyArray<string>>(
  distinguished: Distinguished,
) => Schema.Literals([...distinguished, ...TRANSPORT_OUTCOMES]);

export const UndistinguishedFailure = contractFailure([]);

export const messageOnFailure =
  <
    const Distinguished extends ReadonlyArray<string>,
    M extends { readonly failure: Distinguished[number] | TransportOutcome },
    const AsUnexpected extends ReadonlyArray<string> = [],
  >(settling: {
    readonly failure: Schema.Literals<readonly [...Distinguished, ...typeof TRANSPORT_OUTCOMES]>;
    readonly asUnexpected?: AsUnexpected &
      ReadonlyArray<Exclude<AsUnexpected[number], Distinguished[number] | TransportFailureTag>>;
    readonly toMessage: (failure: Distinguished[number] | TransportOutcome) => M &
      ([Distinguished[number] | TransportOutcome] extends [M["failure"]]
        ? unknown
        : {
            readonly Messageに載せていない失敗がある: Exclude<
              Distinguished[number] | TransportOutcome,
              M["failure"]
            >;
          });
  }) =>
  <A, E extends Tagged, R>(
    call: Effect.Effect<A, E, R> &
      ([Exclude<Distinguished[number] | AsUnexpected[number], TransportFailureTag>] extends [
        DeclaredBy<E>,
      ]
        ? unknown
        : {
            readonly 契約に無い失敗を一覧に書いている: Exclude<
              Distinguished[number] | AsUnexpected[number],
              DeclaredBy<E>
            >;
          }),
  ): Effect.Effect<
    A | M,
    Exclude<E, Settled<E, Distinguished[number] | AsUnexpected[number] | LeftByClientTag>>,
    R
  > => {
    const failureByTag = new Map<string, Distinguished[number] | TransportOutcome>([
      ...Object.entries(TRANSPORT_FAILURES),
      ...Object.entries(LEFT_BY_CLIENT),
      ...(settling.asUnexpected ?? []).map((tag): [string, Unexpected] => [tag, UNEXPECTED]),
      ...settling.failure.literals
        .filter((failure) => !isTransportOutcome(failure))
        .map((failure): [string, typeof failure] => [failure, failure]),
    ]);
    const settled = Effect.catchIf(
      call,
      (
        error,
      ): error is Settled<E, Distinguished[number] | AsUnexpected[number] | LeftByClientTag> =>
        failureByTag.has(error._tag),
      (error) =>
        Effect.succeed(
          settling.toMessage(
            isResponseTimeout(error) ? TIMED_OUT : (failureByTag.get(error._tag) ?? UNEXPECTED),
          ),
        ),
    );
    return settled;
  };
