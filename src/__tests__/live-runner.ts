import { afterEach, beforeEach, expect, spyOn } from "bun:test";
import { Effect, Predicate } from "effect";
import type { DbTx } from "@/db/transaction";
import { withWaitUntil } from "../background";
import type { AppRuntime } from "../runtime";
import { Transaction } from "../transaction";
import { decodeUnknownRecord } from "./config-invariant-helpers";
import { TestDb } from "./test-db";

type Env = Readonly<Record<string, string | undefined>>;

export const setEnv = (values: Env): (() => void) & Disposable => {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  const restore = () => void setEnv(before);
  return Object.assign(restore, { [Symbol.dispose]: restore });
};

export const envForEachTest = (values: Env): void => {
  let restore: (() => void) | undefined;
  beforeEach(() => {
    restore = setEnv(values);
  });
  afterEach(() => restore?.());
};

export const unreachableReason = (error: unknown): string =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code)
    ? error.code
    : Predicate.hasProperty(error, "cause")
      ? unreachableReason(error.cause)
      : String(error);

export const auditRowsFor = (userId: string, eventType: string) =>
  TestDb.use((db) => db.readAuditRows(userId, eventType));

export const auditPayloadsOf = (userId: string, eventType: string) =>
  Effect.map(auditRowsFor(userId, eventType), (rows) => rows.map((row): unknown => row.payload));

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

export const withSpy = <S extends { mockRestore(): void }, A, E, R>(
  install: () => S,
  use: (spy: S) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(Effect.sync(install), use, (spy) =>
    Effect.sync(() => spy.mockRestore()),
  );

export const observing = <A, E, R>(
  program: Effect.Effect<A, E, R>,
): Effect.Effect<{ value: A; logs: string[] }, E, R> =>
  Effect.suspend(() => {
    const logs: string[] = [];
    const record = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
    return withSpy(
      () => spyOn(console, "log").mockImplementation(record),
      () => Effect.map(drained(program), (value) => ({ value, logs })),
    );
  });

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
