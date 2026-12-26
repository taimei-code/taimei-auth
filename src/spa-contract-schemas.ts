import { Schema, SchemaTransformation } from "effect";

const ID_MAX_LENGTH = 64;
export const withoutNul = Schema.makeFilter((value: string) => !value.includes("\0"), {
  expected: "NUL を含まない文字列",
});
export const Id = Schema.String.check(Schema.isBetweenLength(1, ID_MAX_LENGTH), withoutNul);

const ID_OF_NOTHING = "";
const isReadableId = (value: string) => value.length <= ID_MAX_LENGTH && !value.includes("\0");

export const PathId = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (value) => (isReadableId(value) ? value : ID_OF_NOTHING),
      encode: (id) => id,
    }),
  ),
);

export const Ok = Schema.Struct({ ok: Schema.Literal(true) });
export const AccountDeleted = Schema.Struct({ ...Ok.fields, account_deleted: Schema.Boolean });
export const SignedIn = Schema.Struct({
  redirect_url: Schema.String.check(Schema.isMinLength(1)),
});
export const CompanyParams = { companyId: PathId };

export const IsoDateTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/),
).pipe(Schema.decodeTo(Schema.DateTimeUtc, SchemaTransformation.dateTimeUtcFromString));
