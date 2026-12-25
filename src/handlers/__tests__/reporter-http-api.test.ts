import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Cause, Effect, ErrorReporter, Schema } from "effect";
import { failure } from "../../failure";
import type { SentryHandlerTag } from "../../sentry";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { httpApiErrorReporterLayer } from "../reporter-http-api";

class Counted extends failure<Counted>()("Counted", { count: Schema.Finite }, 400) {}

const { exceptions: captured } = recordSentry();
let consoleError: ReturnType<typeof spyOn<Console, "error">>;
beforeEach(() => {
  consoleError = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => consoleError.mockRestore());

const reportUnder = (handler: SentryHandlerTag, cause: Cause.Cause<unknown>) =>
  Effect.runPromise(
    ErrorReporter.report(cause).pipe(Effect.provide(httpApiErrorReporterLayer(handler))),
  );

const sent = () => captured.map(([e, ctx]) => [e, ctx?.tags]);

describe("httpApiErrorReporterLayer", () => {
  test("報告済みの失敗は、別の reporter から報告されても Sentry に 2 回送らない", async () => {
    const defect = new Error("once");
    await reportUnder("spaApi", Cause.die(defect));
    await reportUnder("runRoute", Cause.die(defect));
    expect(sent()).toEqual([[defect, { handler: "spaApi" }]]);
  });

  test("1 つの cause に同じ失敗が failure と defect で入っていても、Sentry には 1 回だけ送る", async () => {
    const error = new Error("twice");
    await reportUnder("spaApi", Cause.combine(Cause.fail(error), Cause.die(error)));
    expect(sent()).toEqual([[error, { handler: "spaApi" }]]);
  });

  test("宣言した失敗は、応答の body に encode できない値でも、報告の中で encode せずに Sentry に送らない", async () => {
    const unencodable = Object.assign(new Counted({ count: 1 }), { count: "not a number" });
    await reportUnder("spaApi", Cause.fail(unencodable));
    expect(captured).toEqual([]);
  });
});
