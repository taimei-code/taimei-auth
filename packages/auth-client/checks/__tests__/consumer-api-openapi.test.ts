import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type JsonSchema, Predicate, Schema, SchemaAST, type SchemaRepresentation } from "effect";
import { HttpApi } from "effect/http-api";
import { ConsumerApi } from "../../src/consumer-api";
import { EXPORT_LIST, OPENAPI_COPY, REPO_ROOT } from "../compare-api-copies";
import { consumerApiOpenApi, exportListOf } from "../write-api-copies";

const committed = (path: string) => Bun.file(join(REPO_ROOT, path)).text();

const UPDATE = "`bun run --cwd packages/auth-client api` で写しを更新する";

describe("api/ の写しは src と同じなので、写しを比べる互換の検査が src の変更を見る", () => {
  test(`api/consumer-api.openapi.json は契約から出した OpenAPI と同じ (違えば ${UPDATE})`, async () => {
    expect(await committed(OPENAPI_COPY)).toBe(consumerApiOpenApi());
  });

  test(`api/exports.txt は src の export の一覧と同じ (違えば ${UPDATE})`, async () => {
    expect(await committed(EXPORT_LIST)).toBe(
      await exportListOf(join(REPO_ROOT, "packages/auth-client")),
    );
  });
});

const fixtureRoots: string[] = [];

afterAll(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test("export の一覧は、subpath と名前ごとに値と型の行を分け、型だけの再 export には値の行を書かない", async () => {
  const root = mkdtempSync(join(tmpdir(), "export-list-"));
  fixtureRoots.push(root);
  mkdirSync(join(root, "src"));
  const files = {
    "package.json": JSON.stringify({ exports: { ".": { types: "./dist/index.d.ts" } } }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { types: [] }, include: ["src"] }),
    "src/declared.ts": [
      "export const value = 1;",
      "export type Alias = string;",
      "export class Both {}",
      "export class Marked {}",
      "export class TypeOnly {}",
    ].join("\n"),
    "src/index.ts": [
      'export { type Alias, Both, type Marked, value } from "./declared";',
      'export type { TypeOnly } from "./declared";',
    ].join("\n"),
  };
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content);

  expect((await exportListOf(root)).split("\n")).toEqual([
    ". Alias type",
    ". Both type",
    ". Both value",
    ". Marked type",
    ". TypeOnly type",
    ". value value",
    "",
  ]);
});

const childrenOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  switch (ast._tag) {
    case "Objects":
      return [
        ...ast.propertySignatures.map((property) => property.type),
        ...ast.indexSignatures.flatMap((index) => [index.parameter, index.type]),
      ];
    case "Arrays":
      return [...ast.elements, ...ast.rest];
    case "Union":
      return ast.types;
    case "String":
    case "Boolean":
    case "Literal":
    case "Null":
    case "Undefined":
      return [];
    default:
      throw new Error(`契約の check を辿れない schema の種類: ${ast._tag}`);
  }
};

const filtersIn = (checks: SchemaAST.Checks | undefined): ReadonlyArray<SchemaAST.Filter<never>> =>
  (checks ?? []).flatMap((check) =>
    check._tag === "FilterGroup" ? filtersIn(check.checks) : [check],
  );

const JSON_TYPE_OF: Readonly<Partial<Record<SchemaAST.AST["_tag"], JsonSchema.Type>>> = {
  String: "string",
  Arrays: "array",
};

type Constrained = {
  readonly type: JsonSchema.Type | undefined;
  readonly filter: SchemaAST.Filter<never>;
};

const filtersUnder = (ast: SchemaAST.AST): ReadonlyArray<Constrained> => [
  ...filtersIn(ast.checks).map((filter) => ({ type: JSON_TYPE_OF[ast._tag], filter })),
  ...childrenOf(ast).flatMap(filtersUnder),
];

const PARSE_OPTION_ANNOTATIONS = [
  HttpApi.ParseOptions,
  HttpApi.ParamsParseOptions,
  HttpApi.QueryParseOptions,
  HttpApi.HeadersParseOptions,
  HttpApi.PayloadParseOptions,
  HttpApi.SuccessParseOptions,
  HttpApi.ErrorParseOptions,
];

const contractSchemas: Array<Schema.Top> = [];
const unwritten: string[] = [];

HttpApi.reflect(ConsumerApi, {
  onGroup: () => {},
  onEndpoint: ({ endpoint, successes, errors, middleware, mergedAnnotations }) => {
    contractSchemas.push(
      ...[endpoint.params, endpoint.query, endpoint.headers].filter(Predicate.isNotUndefined),
      ...[...endpoint.payload.values()].flatMap(({ schemas }) => schemas),
      ...[...successes.values(), ...errors.values()].flatMap((schemas) => [...schemas]),
    );
    unwritten.push(
      ...[...middleware].map(() => `${endpoint.identifier}: middleware`),
      ...PARSE_OPTION_ANNOTATIONS.filter((each) => mergedAnnotations.mapUnsafe.has(each.key)).map(
        (each) => `${endpoint.identifier}: ${each.key}`,
      ),
    );
  },
});

const contractFilters = contractSchemas.flatMap(({ ast }) =>
  filtersUnder(SchemaAST.toEncoded(ast)),
);

const writtenOf = ({ type, filter }: Constrained) =>
  filter.annotations?.toJsonSchema?.({ type, schemas: [] });

const isApproximate = (
  output: SchemaRepresentation.ToJsonSchema.CheckOutput,
): output is readonly [schema: JsonSchema.JsonSchema, approximate: true] => Array.isArray(output);

const objectsIn = (value: unknown): ReadonlyArray<object> => [
  ...(Predicate.isObject(value) ? [value] : []),
  ...(Predicate.isObjectOrArray(value) ? Object.values(value).flatMap(objectsIn) : []),
];

const jsonSchemaWithPattern = (pattern: RegExp) =>
  JSON.stringify(Schema.toJsonSchemaDocument(Schema.String.check(Schema.isPattern(pattern))));

describe("契約の制約は、写しに正確に出る (出ない制約は互換の検査が見つけられない)", () => {
  test("契約のどの check も、JSON Schema への写し方 (toJsonSchema) を持ち、近似でなく正確に写る", () => {
    const inexactChecks = contractFilters
      .filter((each) => {
        const written = writtenOf(each);
        return written === undefined || isApproximate(written);
      })
      .map(({ filter }) => filter.annotations?.representation?.id ?? "unnamed");

    expect(contractFilters.length).toBeGreaterThan(0);
    expect(inexactChecks).toEqual([]);
  });

  test("契約のどの check の写しも、api の OpenAPI の schema に出る", async () => {
    const nodes = objectsIn(JSON.parse(await committed(OPENAPI_COPY)));
    const missing = contractFilters.flatMap((each) => {
      const written = writtenOf(each);
      if (written === undefined || isApproximate(written)) return [];
      const appears = nodes.some((node) => Bun.deepEquals({ ...node, ...written }, node, true));
      return appears ? [] : [written];
    });

    expect(missing).toEqual([]);
  });

  test("契約の endpoint は middleware と decode の option の annotation を持たない (写しに出ない)", () => {
    expect(unwritten).toEqual([]);
  });

  test("契約の正規表現は u flag だけを持ち、写しの pattern は検査する正規表現の source と同じ", () => {
    const patterns = contractFilters
      .filter(({ filter }) => filter.annotations?.representation?.id === "effect/schema/isPattern")
      .map((each) => ({
        checked: each.filter.annotations?.representation?.payload,
        written: writtenOf(each),
      }));

    expect(patterns.length).toBeGreaterThan(0);
    for (const { checked, written } of patterns) {
      expect(checked).toMatchObject({ flags: "u" });
      expect(written).toEqual({
        pattern: Predicate.hasProperty(checked, "source") ? checked.source : undefined,
      });
    }
  });

  test("effect の isPattern は u flag の無い正規表現を JSON Schema (OpenAPI の schema) に出さない (契約の正規表現が u flag を持つ理由)", () => {
    expect(jsonSchemaWithPattern(/^a$/)).not.toContain(`"pattern"`);
    expect(jsonSchemaWithPattern(/^a$/u)).toContain(`"pattern"`);
  });

  test("effect の isBetweenLength は文字列の最小の長さを半分に丸めた近似で JSON Schema に出す (契約が写し方を上書きする理由)", () => {
    const minLengthOf = (minimum: number) =>
      Schema.toJsonSchemaDocument(Schema.String.check(Schema.isBetweenLength(minimum, 64))).schema;

    expect(minLengthOf(2)).toMatchObject({ minLength: 1 });
  });
});
