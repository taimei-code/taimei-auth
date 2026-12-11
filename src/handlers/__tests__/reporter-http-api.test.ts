import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Cause, Effect, ErrorReporter } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { httpApiErrorReporterLayer } from "../reporter-http-api";

const { exceptions: captured } = recordSentry();
let consoleError: ReturnType<typeof spyOn>;
beforeEach(() => {
  captured.length = 0;
  consoleError = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => consoleError.mockRestore());

const reportUnder = (handler: string, defect: unknown) =>
  Effect.runPromise(
    ErrorReporter.report(Cause.die(defect)).pipe(
      Effect.provide(httpApiErrorReporterLayer(handler)),
    ),
  );

describe("httpApiErrorReporterLayer", () => {
  test("渡した handler の名前を、console の label と Sentry の tag に付ける", async () => {
    const defect = new Error("bug");
    await reportUnder("consumerApi", defect);
    expect(consoleError.mock.calls.map(([label]: unknown[]) => label)).toEqual([
      expect.stringMatching(/^\[consumerApi\] /),
    ]);
    expect(captured.map(([e, ctx]) => [e, ctx?.tags])).toEqual([
      [defect, { handler: "consumerApi" }],
    ]);
  });

  test("報告済みの失敗は、別の reporter から報告されても Sentry に 2 回送らない", async () => {
    const defect = new Error("once");
    await reportUnder("spaApi", defect);
    await reportUnder("consumerApi", defect);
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
});
