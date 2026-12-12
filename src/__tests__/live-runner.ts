import { expect } from "bun:test";
import { Effect, Layer, Predicate } from "effect";
import type { DbTx } from "@/db/transaction";
import { withWaitUntil } from "../background";
import { type AppRuntime, type AppServices, appLayer } from "../runtime";
import { Transaction, TransactionLive } from "../transaction";
import { decodeUnknownRecord } from "./config-invariant-helpers";
import { TestDb, testDbLayer, testDbMigrations } from "./test-db";
import { testTtlStore } from "./test-ttl-store";
import { fakeFlagship } from "../../testing/feature-flags";
import { recordingEmailSender } from "../../testing/sent-links";

export type TestServices = AppServices | TestDb;

const testAppLayer = appLayer(testTtlStore, fakeFlagship().layer, recordingEmailSender);

const MIGRATE_COMMANDS = "bun run db:migrate && bun run db:migrate-manual";

let reachabilityCheck: Promise<void> | undefined;

const requireReachableDatabase = (): Promise<void> =>
  (reachabilityCheck ??= Effect.runPromise(
    testDbMigrations.unappliedMigrationCount().pipe(
      Effect.catchTag("DbError", ({ cause }) =>
        Effect.die(
          new Error(
            `DB に接続できない (${unreachableReason(cause)})。.env の DATABASE_URL を確かめ、docker compose up auth-postgres -d && ${MIGRATE_COMMANDS} を実行する`,
          ),
        ),
      ),
      Effect.flatMap((unapplied) =>
        unapplied > 0
          ? Effect.die(
              new Error(
                `DB に当たっていない migration が ${unapplied} 件ある。${MIGRATE_COMMANDS} を実行する`,
              ),
            )
          : Effect.void,
      ),
    ),
  ));

export const unreachableReason = (error: unknown): string =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code)
    ? error.code
    : Predicate.hasProperty(error, "cause")
      ? unreachableReason(error.cause)
      : String(error);

const runTest =
  (prefix: string) =>
  <A, E>(program: Effect.Effect<A, E, TestServices>): Promise<A> =>
    requireReachableDatabase().then(() =>
      Effect.runPromise(Effect.provide(program, Layer.merge(testDbLayer(prefix), testAppLayer))),
    );

export const dbTest = (prefix: string) => {
  const run = runTest(prefix);
  return { run, cleanup: () => run(TestDb.use((db) => db.cleanup())) };
};

export const auditRowsFor = (userId: string, eventType: string) =>
  TestDb.use((db) => db.readAuditRows(userId, eventType));

export const auditPayloadOf = (row: { readonly payload: unknown } | undefined) => {
  if (row === undefined) throw new Error("監査の行が無い");
  return decodeUnknownRecord(row.payload);
};

export const fetchStub = (
  impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch => Object.assign(impl, { preconnect: globalThis.fetch.preconnect });

export const expectFailure = (e: unknown, cls: new () => { readonly _tag: string }): void => {
  expect(e).toBeInstanceOf(cls);
};

export const inTx = <A, E, R>(f: (tx: DbTx) => Effect.Effect<A, E, R>) =>
  Transaction.use((tx) => tx.run(f));

export const drained = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    const pending: Promise<unknown>[] = [];
    const exit = yield* Effect.promise(async () => {
      const exit = await withWaitUntil(
        (promise) => {
          pending.push(promise);
        },
        () => Effect.runPromiseExitWith(context)(program),
      );
      await Promise.allSettled(pending);
      return exit;
    });
    return yield* exit;
  });

export const observing = <A, E, R>(
  program: Effect.Effect<A, E, R>,
): Effect.Effect<{ value: A; logs: string[] }, E, R> =>
  Effect.gen(function* () {
    const logs: string[] = [];
    const value = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const original = console.log;
        console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));
        return original;
      }),
      () => drained(program),
      (original) =>
        Effect.sync(() => {
          console.log = original;
        }),
    );
    return { value, logs };
  });

export const withSpy = <S extends { mockRestore(): void }, A, E, R>(
  install: () => S,
  use: (spy: S) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(Effect.sync(install), use, (spy) =>
    Effect.sync(() => spy.mockRestore()),
  );

const stubOf = <T extends object>(impl: Partial<T>): T =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 試験の service の偽物は、渡していない method を呼ぶと die する Proxy で、method だけの型に限る
  new Proxy(impl, {
    get: (target, key) =>
      key in target
        ? Reflect.get(target, key)
        : () => Effect.die(new Error(`test Layer: ${String(key)} は未実装`)),
  }) as T;

export const partial = <T extends Record<keyof T, ((...args: never[]) => unknown) | undefined>>(
  impl: Partial<T>,
): T => stubOf(impl);

export const runtimeWith = (impl: Pick<AppRuntime, "runPromise">): AppRuntime =>
  stubOf<AppRuntime>(impl);

export const expectLiveMiss = async <A, E, R>(
  lookup: Effect.Effect<A, E, R>,
  layer: Layer.Layer<R>,
): Promise<void> => {
  expect(await Effect.runPromise(Effect.provide(lookup, layer))).toBeUndefined();
};

export const recordingTransaction = (): {
  layer: Layer.Layer<Transaction>;
  readonly calls: { n: number };
} => {
  const calls = { n: 0 };
  const layer = Layer.effect(
    Transaction,
    Effect.map(Transaction, (live) =>
      Transaction.of({
        run: (f) =>
          Effect.suspend(() => {
            calls.n += 1;
            return live.run(f);
          }),
      }),
    ),
  ).pipe(Layer.provide(TransactionLive));
  return { layer, calls };
};
