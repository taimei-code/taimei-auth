import { Cause, Predicate, Schema } from "effect";
import { type BoundaryError, isBoundaryError } from "../errors";
import { isWireStatus, type WireFailure, type WireStatus } from "../failure";
import type {
  Forbidden,
  InvalidArgument,
  NotFound,
  RateLimited,
  ServiceKeyMisconfigured,
  ServiceKeyRejected,
} from "../failures";
import { type CaptureContext, Sentry } from "../sentry";

type OnlyWireFailures<E extends WireFailure> = E;

export type RouteError =
  | BoundaryError
  | OnlyWireFailures<
      | Forbidden
      | InvalidArgument
      | NotFound
      | RateLimited
      | ServiceKeyRejected
      | ServiceKeyMisconfigured
    >;

export type ClientFacing = {
  readonly failure: object;
  readonly tag: string;
  readonly status: WireStatus;
  readonly codec: Schema.Codec<unknown>;
};

export const JSON_HEADERS = { "content-type": "application/json" } as const;

export function clientFacingErrorResponse({ failure, status, codec }: ClientFacing): Response {
  const body = Schema.encodeUnknownSync(codec)(failure);
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const TEXT_HEADERS = { "content-type": "text/plain; charset=UTF-8" } as const;

export function internalErrorResponse(): Response {
  return new Response("Internal Server Error", { status: 500, headers: TEXT_HEADERS });
}

export const parseClientFacingError = (e: unknown): ClientFacing | undefined => {
  if (!Predicate.isObject(e) || !Predicate.isString(e._tag)) return undefined;
  const schema: unknown = e.constructor;
  if (!Schema.isSchema(schema)) return undefined;
  const status = schema.ast.annotations?.httpApiStatus;
  if (!isWireStatus(status)) return undefined;
  return {
    failure: e,
    tag: e._tag,
    status,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- httpApiStatus の注釈を持つ failure の class は services を要らない schema で、Schema.isSchema は services の型まで絞れない
    codec: schema as Schema.Codec<unknown>,
  };
};

type Report = Pick<CaptureContext, "tags" | "extra"> & { label: string };

const toInternal = (e: unknown) =>
  isBoundaryError(e)
    ? { error: e.cause, level: "warning" as const }
    : { error: e, level: "error" as const };

const send = ({ error, level }: ReturnType<typeof toInternal>, { label, ...context }: Report) => {
  console.error(label, error);
  try {
    Sentry.captureException(error, { ...context, level });
  } catch (reportError) {
    console.error(`${label} failed to report to Sentry`, reportError);
  }
};

export function settleCause<W>(
  cause: Cause.Cause<unknown>,
  parseClientFacing: (e: unknown) => W | undefined,
  report: Report,
): { failure: W | undefined; reported: readonly unknown[] } {
  let failure: W | undefined;
  const internal: ReturnType<typeof toInternal>[] = [];
  for (const reason of cause.reasons) {
    if (Cause.isFailReason(reason)) {
      const clientFacing = isBoundaryError(reason.error)
        ? undefined
        : parseClientFacing(reason.error);
      if (clientFacing === undefined) internal.push(toInternal(reason.error));
      else failure ??= clientFacing;
    } else if (Cause.isDieReason(reason)) internal.push(toInternal(reason.defect));
  }
  if (failure === undefined && internal.length === 0) {
    internal.push(toInternal(new Error(Cause.pretty(cause))));
  }
  for (const r of internal) send(r, report);
  return { failure, reported: internal.map((r) => r.error) };
}

export function captureThrown(error: unknown, component: string): void {
  send(toInternal(error), { label: `[${component}]`, tags: { component } });
}
