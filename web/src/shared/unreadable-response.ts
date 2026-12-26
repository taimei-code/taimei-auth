import {
  REPORTED_POSITIONS_MAX,
  REPORTED_TEXT_MAX_LENGTH,
  WHOLE_BODY,
} from "@core/client-report/client-report-contract";
import { Array, Cause, Match, Option, Schema, SchemaIssue } from "effect";
import { HttpClientError } from "effect/http";

const SERVER_FAILURE_STATUS = 500;

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

const segmentText = (segment: PropertyKey | { readonly key: PropertyKey }): string => {
  const key = typeof segment === "object" ? segment.key : segment;
  return typeof key === "number" ? "[]" : String(key);
};

const positionsOf = ({ issue }: Schema.SchemaError): ReadonlyArray<string> =>
  Array.dedupe(
    formatIssue(issue).issues.map(({ path = [] }) =>
      path.length === 0
        ? WHOLE_BODY
        : path.map(segmentText).join(".").slice(0, REPORTED_TEXT_MAX_LENGTH),
    ),
  ).slice(0, REPORTED_POSITIONS_MAX);

const isOutsideContract = (error: unknown): boolean =>
  HttpClientError.isHttpClientError(error) &&
  Match.value(error.reason).pipe(
    Match.tag("DecodeError", ({ response }) => response.status < SERVER_FAILURE_STATUS),
    Match.orElse(() => false),
  );

export const unreadablePositionsOf = (
  cause: Cause.Cause<unknown>,
): Option.Option<ReadonlyArray<string>> => {
  const failures = cause.reasons.filter(Cause.isFailReason).map(({ error }) => error);
  return Option.orElse(
    Option.map(Array.findFirst(failures, Schema.isSchemaError), positionsOf),
    () => (failures.some(isOutsideContract) ? Option.some([WHOLE_BODY]) : Option.none()),
  );
};
