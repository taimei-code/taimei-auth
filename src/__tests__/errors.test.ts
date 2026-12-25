import { describe, expect, test } from "bun:test";
import { Cause, Effect } from "effect";
import {
  AuthApiError,
  type BoundaryError,
  DbError,
  timeoutAsBoundary,
  TtlStoreError,
  tryAuthApi,
  tryDb,
  tryTtlStore,
} from "../errors";
import { InvalidArgument } from "../failures";

const boom = new Error("boom");

describe("tryDb / tryAuthApi / tryTtlStore (Promise → boundary error)", () => {
  test.each<
    [
      string,
      (thunk: () => Promise<never>) => Effect.Effect<never, BoundaryError>,
      () => Promise<never>,
      new (args: { cause: unknown }) => BoundaryError,
    ]
  >([
    ["tryDb の reject", tryDb, () => Promise.reject(boom), DbError],
    [
      "tryDb の同期 throw (fail-open にならない)",
      tryDb,
      () => {
        throw boom;
      },
      DbError,
    ],
    ["tryTtlStore の reject", tryTtlStore, () => Promise.reject(boom), TtlStoreError],
    ["tryAuthApi の reject", tryAuthApi, () => Promise.reject(boom), AuthApiError],
  ])("%s は、cause の identity を保った boundary error になる", async (_, wrap, thunk, Class) => {
    const failure = await Effect.runPromise(Effect.flip(wrap(thunk)));

    expect(failure).toBeInstanceOf(Class);
    expect(Object.hasOwn(failure, "_tag")).toBe(true);
    expect(failure.cause).toBe(boom);
  });

  test("期限内に終わらない境界呼び出しは boundary error (cause = TimeoutError) になる", async () => {
    const wrap = timeoutAsBoundary(TtlStoreError, "10 millis");

    const failure = await Effect.runPromise(
      Effect.flip(wrap(tryTtlStore(() => new Promise<never>(() => {})))),
    );

    expect(failure).toBeInstanceOf(TtlStoreError);
    expect(Cause.isTimeoutError(failure.cause)).toBe(true);
  });
});

test("InvalidArgument は details を指定しなければ持たず、指定すれば同一 object を持つ", () => {
  const details = { formErrors: [], fieldErrors: { email: ["x"] } };

  expect(new InvalidArgument({}).details).toBeUndefined();
  expect(new InvalidArgument({ details }).details).toBe(details);
});
