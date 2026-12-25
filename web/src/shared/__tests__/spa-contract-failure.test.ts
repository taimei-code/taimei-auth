import { describe, expect, test } from "bun:test";
import { Data, Effect, Schema } from "effect";

import { contractFailure, messageOnFailure, UndistinguishedFailure } from "../spa-contract-failure";

class Forbidden extends Data.TaggedError("Forbidden") {}
class LastOwner extends Data.TaggedError("LastOwner") {}
class Unexpected extends Data.TaggedError("Unexpected") {}
class HttpClientError extends Data.TaggedError("HttpClientError") {}
class SchemaError extends Data.TaggedError("SchemaError") {}

type Failure = Forbidden | LastOwner | Unexpected | HttpClientError | SchemaError;

const LeaveFailure = contractFailure(["LastOwner"]);

const settled = (failure: Failure): Promise<unknown> =>
  Effect.runPromise(
    Effect.fail(failure).pipe(
      messageOnFailure({
        failure: LeaveFailure,
        asUnexpected: ["Forbidden"],
        toMessage: (failure) => ({ failure }),
      }),
      Effect.catch((unsettled) => Effect.succeed({ unsettled: unsettled._tag })),
    ),
  );

describe("SPA の API 契約の失敗を Message に写す", () => {
  test.each([
    ["区別する失敗は同じ名前", new LastOwner(), { failure: "LastOwner" }],
    ["想定外に倒す失敗は想定外", new Forbidden(), { failure: "Unexpected" }],
    ["通信の失敗は一覧に書かなくても想定外", new HttpClientError(), { failure: "Unexpected" }],
    ["decode の失敗は一覧に書かなくても想定外", new SchemaError(), { failure: "Unexpected" }],
    ["一覧に無い失敗は失敗のまま", new Unexpected(), { unsettled: "Unexpected" }],
  ])("%s になる", async (_, failure, outcome) => {
    expect(await settled(failure)).toEqual(outcome);
  });

  test("失敗を区別しない一覧は、どの失敗も想定外にする", async () => {
    const hidden = Effect.fail(new Forbidden()).pipe(
      messageOnFailure({
        failure: UndistinguishedFailure,
        asUnexpected: ["Forbidden"],
        toMessage: (failure) => ({ failure }),
      }),
    );
    expect(await Effect.runPromise(hidden)).toEqual({ failure: "Unexpected" });
  });

  test("Message に載せる失敗の schema は、想定外に倒す失敗の名前を受け付けない", () => {
    const names = ["LastOwner", "TimedOut", "Unexpected", "Forbidden"];
    expect(names.filter(Schema.is(LeaveFailure))).toEqual(["LastOwner", "TimedOut", "Unexpected"]);
  });
});
