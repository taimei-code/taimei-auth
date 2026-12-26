import { Effect, Predicate, Record } from "effect";

const TRANSPORT_HANDLER_TAGS = ["spaApi", "consumerApi", "runRoute", "runMiddleware"] as const;

const OPERATION_HANDLER_TAGS = [
  "health",
  "loginShortcut",
  "authEntryRedirect",
  "accountInvitation",
  "consumerApiSession",
] as const;

export type SentryHandlerTag =
  | (typeof TRANSPORT_HANDLER_TAGS)[number]
  | (typeof OPERATION_HANDLER_TAGS)[number];

export type CaptureContext = {
  level?: "fatal" | "error" | "warning" | "info" | "debug";
  tags?: { readonly handler?: SentryHandlerTag; readonly [key: string]: string | undefined };
  extra?: { readonly [key: string]: unknown };
};

export interface SentryBackend {
  captureException(error: unknown, context?: CaptureContext): void;
  captureMessage(message: string, context?: CaptureContext): void;
}

export const consoleSentryBackend: SentryBackend = {
  captureException: (error) => console.error("[sentry:noop] captureException", error),
  captureMessage: (message, context) =>
    console.warn("[sentry:noop] captureMessage", message, context?.tags),
};

let backend: SentryBackend = consoleSentryBackend;

export function setSentryBackend(next: SentryBackend): void {
  backend = next;
}

export const Sentry = {
  captureException: (error: unknown, context?: CaptureContext): void =>
    backend.captureException(error, context),
  captureMessage: (message: string, context?: CaptureContext): void =>
    backend.captureMessage(message, context),
};

const bestEffort = (send: () => void): Effect.Effect<void> =>
  Effect.sync(send).pipe(
    Effect.catchDefect((defect) =>
      Effect.sync(() => console.error("[sentry] capture failed", defect)),
    ),
  );

export const captureException = (error: unknown, context?: CaptureContext) =>
  bestEffort(() => Sentry.captureException(error, context));

export const captureMessage = (message: string, context?: CaptureContext) =>
  bestEffort(() => Sentry.captureMessage(message, context));

export const captureCause =
  (context?: CaptureContext) =>
  (failure: { readonly cause: unknown }): Effect.Effect<void> =>
    captureException(failure.cause, { level: "warning", ...context });

export const captureCauseAs =
  <A>(value: A, context?: CaptureContext) =>
  (failure: { readonly cause: unknown }): Effect.Effect<A> =>
    captureCause(context)(failure).pipe(Effect.as(value));

type SentryEventRequest = {
  method?: string;
  url?: string;
  headers?: { readonly [name: string]: string };
  data?: unknown;
  cookies?: unknown;
  query_string?: unknown;
};

const FIELDS_HOLDING_ERROR_TEXT = [
  "message",
  "exception",
  "breadcrumbs",
  "extra",
  "contexts",
] as const;

export type SentryEvent = {
  [Field in (typeof FIELDS_HOLDING_ERROR_TEXT)[number]]?: unknown;
} & { request?: SentryEventRequest };

const FORWARDED_REQUEST_HEADERS = new Set([
  "accept",
  "content-length",
  "content-type",
  "user-agent",
]);

const urlWithoutQuery = (url: string): string => {
  if (!URL.canParse(url)) return "[unparsable url]";
  const parsed = new URL(url);
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
};

const withoutRequestSecrets = <E extends SentryEvent>(event: E): E => {
  const { request } = event;
  if (!request) return event;
  return {
    ...event,
    request: {
      method: request.method,
      url: request.url === undefined ? undefined : urlWithoutQuery(request.url),
      headers: Object.fromEntries(
        Object.entries(request.headers ?? {}).filter(([name]) =>
          FORWARDED_REQUEST_HEADERS.has(name.toLowerCase()),
        ),
      ),
    },
  };
};

const SQL_VALUES_IN_DRIZZLE_MESSAGE = /\nparams: [\s\S]*?(?=\n {4}at |$)/g;

const withoutSqlValuesIn = (value: unknown): unknown => {
  if (typeof value === "string") return value.replace(SQL_VALUES_IN_DRIZZLE_MESSAGE, "");
  if (Array.isArray(value)) return value.map(withoutSqlValuesIn);
  return Predicate.isObject(value) ? Record.map(value, withoutSqlValuesIn) : value;
};

const withoutSqlValues = <E extends SentryEvent>(event: E): E => ({
  ...event,
  ...Object.fromEntries(
    FIELDS_HOLDING_ERROR_TEXT.filter((field) => event[field] !== undefined).map((field) => [
      field,
      withoutSqlValuesIn(event[field]),
    ]),
  ),
});

export const withoutSecrets = <E extends SentryEvent>(event: E): E =>
  withoutSqlValues(withoutRequestSecrets(event));

export const SENTRY_REQUEST_PRIVACY = {
  sendDefaultPii: false,
  beforeSend: withoutSecrets,
  beforeSendTransaction: withoutSecrets,
} as const;
