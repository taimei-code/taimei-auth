import { Data, type Duration, Effect } from "effect";

export class DbError extends Data.TaggedError("DbError")<{ readonly cause: unknown }> {}

export class AuthApiError extends Data.TaggedError("AuthApiError")<{ readonly cause: unknown }> {}

export class TtlStoreError extends Data.TaggedError("TtlStoreError")<{ readonly cause: unknown }> {}

export class EmailError extends Data.TaggedError("EmailError")<{ readonly cause: unknown }> {}

export type BoundaryError = DbError | AuthApiError | TtlStoreError | EmailError;

export const isBoundaryError = (e: unknown): e is BoundaryError =>
  e instanceof DbError ||
  e instanceof AuthApiError ||
  e instanceof TtlStoreError ||
  e instanceof EmailError;

type BoundaryFailure<Err> = new (args: { readonly cause: unknown }) => Err;

const tryBoundary =
  <Err>(Failure: BoundaryFailure<Err>) =>
  <A>(thunk: () => Promise<A>): Effect.Effect<A, Err> =>
    Effect.tryPromise({ try: thunk, catch: (cause) => new Failure({ cause }) });

export const tryDb = tryBoundary(DbError);
export const tryAuthApi = tryBoundary(AuthApiError);
export const tryTtlStore = tryBoundary(TtlStoreError);
export const tryEmail = tryBoundary(EmailError);

type Lifted<F extends (...args: never[]) => Promise<unknown>> = (
  ...args: Parameters<F>
) => Effect.Effect<Awaited<ReturnType<F>>, DbError>;

const liftDb =
  (fn: (...args: never[]) => Promise<unknown>) =>
  (...args: never[]) =>
    tryDb(() => fn(...args));

export type LiftedModule<M> = {
  [K in keyof M as M[K] extends (...args: never[]) => Promise<unknown> ? K : never]: M[K] extends (
    ...args: never[]
  ) => Promise<unknown>
    ? Lifted<M[K]>
    : never;
};

export const liftAll = <M extends object>(module: M): LiftedModule<M> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- key ごとの関数の型は Object.fromEntries を通ると型検査が追えない
  Object.fromEntries(
    Object.entries(module).flatMap(([key, value]): [string, unknown][] =>
      // oxlint-disable-next-line typescript/no-unsafe-argument -- 実行時に確かめられるのは関数かどうかだけで、Promise を返す関数の型は M の key ごとの型からしか決まらない
      typeof value === "function" ? [[key, liftDb(value)]] : [],
    ),
  ) as LiftedModule<M>;

export const timeoutAsBoundary =
  <Err>(Failure: BoundaryFailure<Err>, duration: Duration.Input) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | Err, R> =>
    effect.pipe(
      Effect.timeout(duration),
      Effect.catchTag("TimeoutError", (cause) => Effect.fail(new Failure({ cause }))),
    );
