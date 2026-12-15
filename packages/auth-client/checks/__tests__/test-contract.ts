import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
  { httpApiStatus: 401 },
) {}

type AnySchema = Schema.Codec<unknown, unknown>;

type Fields = Readonly<Record<string, AnySchema | Schema.optional<AnySchema>>>;

export type Parts = {
  readonly readPath: `/${string}`;
  readonly headers: Fields;
  readonly level: AnySchema;
  readonly refPattern: RegExp;
  readonly maxIdLength: number;
  readonly readFields: Fields;
  readonly payloadFields: Fields;
  readonly maxIds: number;
  readonly answerVariants: ReadonlyArray<AnySchema>;
  readonly failures: ReadonlyArray<AnySchema>;
};

export const BASE_PARTS: Parts = {
  readPath: "/read",
  headers: { token: Schema.optional(Schema.String) },
  level: Schema.Literals(["low", "mid", "high"]),
  refPattern: /^ref_[A-Za-z0-9_-]{24}$/,
  maxIdLength: 64,
  readFields: { flagged: Schema.Boolean },
  payloadFields: {},
  maxIds: 1000,
  answerVariants: [
    Schema.TaggedStruct("Found", { ids: Schema.Array(Schema.String) }),
    Schema.TaggedStruct("Removed", {}),
    Schema.TaggedStruct("Missing", {}),
  ],
  failures: [Unauthorized],
};

const groupOf = (parts: Parts) => {
  const Ref = Schema.String.check(Schema.isPattern(parts.refPattern)).pipe(Schema.brand("Ref"));
  const Id = Schema.String.check(Schema.isBetweenLength(1, parts.maxIdLength));
  const Reading: AnySchema = Schema.Struct({
    current: Schema.NullOr(Schema.Struct({ ref: Ref })),
    level: parts.level,
    ...parts.readFields,
  });
  const Payload: AnySchema = Schema.Struct({
    ref: Ref,
    ids: Schema.Array(Id).check(Schema.isMaxLength(parts.maxIds)),
    ...parts.payloadFields,
  });
  return HttpApiGroup.make("reader").add(
    HttpApiEndpoint.get("read", parts.readPath, {
      headers: parts.headers,
      success: Reading,
      error: parts.failures,
    }),
    HttpApiEndpoint.post("check", "/check", {
      payload: Payload,
      success: Schema.Union(parts.answerVariants),
    }),
  );
};

export const contractOf = (parts: Parts) => HttpApi.make("test-api").add(groupOf(parts));

export const contractWithPingOf = (parts: Parts) =>
  HttpApi.make("test-api").add(
    groupOf(parts).add(
      HttpApiEndpoint.get("ping", "/ping", {
        success: Schema.Struct({ ok: Schema.Boolean }),
      }),
    ),
  );
