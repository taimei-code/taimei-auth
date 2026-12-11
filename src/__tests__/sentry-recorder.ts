import { afterAll, beforeAll } from "bun:test";
import { type CaptureContext, consoleSentryBackend, setSentryBackend } from "../sentry";

export type SentryMessage = { message: string; context?: CaptureContext };

export function recordSentry(): {
  exceptions: Array<[unknown, CaptureContext | undefined]>;
  messages: SentryMessage[];
  auditFailureEvents(): unknown[];
  warnings(): Array<[unknown, CaptureContext | undefined]>;
  failNextCapture(error: unknown): void;
  reset(): void;
} {
  const exceptions: Array<[unknown, CaptureContext | undefined]> = [];
  const messages: SentryMessage[] = [];
  const failures: unknown[] = [];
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
    failNextCapture: (error) => {
      failures.push(error);
    },
    reset: () => {
      exceptions.length = 0;
      messages.length = 0;
      failures.length = 0;
    },
  };
}
