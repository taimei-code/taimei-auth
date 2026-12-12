import { Cause, Context, ErrorReporter } from "effect";
import { HttpServerRequest } from "effect/http";
import { parseClientFacingError, settleCause } from "./client-facing-error";
import type { SentryHandlerTag } from "../sentry";

const reported = new WeakSet<object>();

const markReportable = (reason: Cause.Reason<unknown>) => {
  if (reason._tag === "Interrupt") return false;
  const value = reason._tag === "Fail" ? reason.error : reason.defect;
  if (typeof value !== "object" || value === null) return true;
  if (reported.has(value) || ErrorReporter.isIgnored(value)) return false;
  reported.add(value);
  return true;
};

const httpApiErrorReporter = (handler: SentryHandlerTag): ErrorReporter.ErrorReporter => ({
  [ErrorReporter.TypeId]: ErrorReporter.TypeId,
  report: ({ cause, fiber }) => {
    const reportable = cause.reasons.filter(markReportable);
    if (reportable.length === 0) return;
    const request = Context.getOrUndefined(fiber.context, HttpServerRequest.HttpServerRequest);
    const method = request?.method;
    const path = request && URL.parse(request.url, "http://localhost")?.pathname;
    settleCause(Cause.fromReasons(reportable), parseClientFacingError, {
      label: `[${handler}] ${method} ${path}`,
      tags: { handler },
      extra: { method, path },
    });
  },
});

export const httpApiErrorReporterLayer = (handler: SentryHandlerTag) =>
  ErrorReporter.layer([httpApiErrorReporter(handler)]);
