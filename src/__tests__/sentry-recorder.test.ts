import { expect, test } from "bun:test";
import { Effect } from "effect";
import { captureException, captureMessage } from "../sentry";
import { recordSentry } from "./sentry-recorder";

const sentry = recordSentry();

test("captureException と captureMessage の送信は、差し替えた backend に別々に届く", async () => {
  const error = new Error("boom");

  await Effect.runPromise(
    Effect.andThen(
      captureException(error, { level: "warning" }),
      captureMessage("hello", { level: "info" }),
    ),
  );

  expect(sentry.exceptions).toEqual([[error, { level: "warning" }]]);
  expect(sentry.messages).toEqual([{ message: "hello", context: { level: "info" } }]);
});
