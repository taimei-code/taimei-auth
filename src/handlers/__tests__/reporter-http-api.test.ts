import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Cause, Effect, ErrorReporter, Schema } from "effect";
import { failure } from "../../failure";
import { recordSentry } from "../../__tests__/sentry-recorder";
import type { SentryHandlerTag } from "../../sentry";
import { httpApiErrorReporterLayer } from "../reporter-http-api";

class Counted extends failure<Counted>()("Counted", { count: Schema.Finite }, 400) {}

const { exceptions: captured } = recordSentry();
let consoleError: ReturnType<typeof spyOn<Console, "error">>;
beforeEach(() => {
  captured.length = 0;
  consoleError = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => consoleError.mockRestore());

const reportUnder = (handler: SentryHandlerTag, defect: unknown) =>
  Effect.runPromise(
    ErrorReporter.report(Cause.die(defect)).pipe(
      Effect.provide(httpApiErrorReporterLayer(handler)),
    ),
  );

describe("httpApiErrorReporterLayer", () => {
  test("渡した handler の名前を、console の label と Sentry の tag に付ける", async () => {
    const defect = new Error("bug");
    await reportUnder("spaApi", defect);
    expect(consoleError.mock.calls.map(([label]: unknown[]) => label)).toEqual([
      expect.stringMatching(/^\[spaApi\] /),
    ]);
    expect(captured.map(([e, ctx]) => [e, ctx?.tags])).toEqual([[defect, { handler: "spaApi" }]]);
  });

  test("報告済みの失敗は、別の reporter から報告されても Sentry に 2 回送らない", async () => {
    const defect = new Error("once");
    await reportUnder("spaApi", defect);
    await reportUnder("runRoute", defect);
    expect(captured.map(([e, ctx]) => [e, ctx?.tags])).toEqual([[defect, { handler: "spaApi" }]]);
  });

  test("1 つの cause に同じ失敗が failure と defect で入っていても、Sentry には 1 回だけ送る", async () => {
    const error = new Error("twice");
    await Effect.runPromise(
      ErrorReporter.report(Cause.combine(Cause.fail(error), Cause.die(error))).pipe(
        Effect.provide(httpApiErrorReporterLayer("spaApi")),
      ),
    );
    expect(captured.map(([e]) => e)).toEqual([error]);
  });

  test("宣言した失敗は、応答の body に encode できない値でも、報告の中で encode せずに Sentry に送らない", async () => {
    const unencodable = Object.assign(new Counted({ count: 1 }), { count: "not a number" });
    await Effect.runPromise(
      ErrorReporter.report(Cause.fail(unencodable)).pipe(
        Effect.provide(httpApiErrorReporterLayer("spaApi")),
      ),
    );
    expect(captured).toEqual([]);
  });
});
