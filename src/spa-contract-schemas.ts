import { Record, Schema, SchemaTransformation } from "effect";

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

type SnakeCase<Name extends string> = Name extends `${infer Head}${infer Tail}`
  ? `${Head extends Lowercase<Head> ? Head : `_${Lowercase<Head>}`}${SnakeCase<Tail>}`
  : Name;

type WireKeys<Fields> = { readonly [Key in keyof Fields]: SnakeCase<Key & string> };

const snakeCase = (name: string) => name.replace(/[A-Z]/g, (upper) => `_${upper.toLowerCase()}`);

export const WireStruct = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct(fields).pipe(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 欄ごとの wire の名前は、Record.map を通ると型検査が追えない
    Schema.encodeKeys(Record.map(fields, (_, name) => snakeCase(name)) as WireKeys<Fields>),
  );

export const Ok = Schema.Struct({ ok: Schema.Literal(true) });
export const AccountDeleted = WireStruct({ ...Ok.fields, accountDeleted: Schema.Boolean });
export const SignedIn = WireStruct({
  redirectUrl: Schema.String.check(Schema.isMinLength(1)),
});
export const CompanyParams = { companyId: PathId };

export const IsoDateTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/),
).pipe(Schema.decodeTo(Schema.Date, SchemaTransformation.dateFromString));
