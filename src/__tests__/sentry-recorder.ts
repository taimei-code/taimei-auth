import { afterAll, beforeAll, beforeEach } from "bun:test";
import { type CaptureContext, consoleSentryBackend, setSentryBackend } from "../sentry";

type SentryMessage = { message: string; context?: CaptureContext };

export function recordSentry() {
  const exceptions: Array<[unknown, CaptureContext | undefined]> = [];
  const messages: SentryMessage[] = [];
  const failures: unknown[] = [];
  const reset = () => {
    exceptions.length = 0;
    messages.length = 0;
    failures.length = 0;
  };
  beforeEach(reset);
  beforeAll(() => {
    setSentryBackend({
      captureException: (error, context) => {
        if (failures.length > 0) throw failures.shift();
        exceptions.push([error, context]);
      },
      captureMessage: (message, context) => {
        messages.push({ message, context });
      },
    });
  });
  afterAll(() => setSentryBackend(consoleSentryBackend));
  return {
    exceptions,
    messages,
    auditFailureEvents: () =>
      exceptions
        .filter(([, context]) => context?.tags?.component === "audit-log")
        .map(([, context]) => context?.tags?.event),
    warnings: () => exceptions.filter(([, context]) => context?.level === "warning"),
    failNextCapture: (error: unknown) => {
      failures.push(error);
    },
    reset,
  };
}
