import { describe, expect, test } from "bun:test";
import {
  Predicate,
  Schema,
  type SchemaAST,
  type JsonSchema,
  type SchemaRepresentation,
} from "effect";
import { COMPANY_ID_PATTERN } from "../../src/company-id";
import { CONSUMER_API_PATH, ConsumerApi, MAX_CHECKED_USER_IDS } from "../../src/consumer-api";
import { childrenOf, filtersIn, shapesOf } from "../breaking-changes";
import { CONSUMER_API_OPENAPI_COPY, consumerApiOpenApi } from "../consumer-api-openapi";

type Constrained = {
  readonly type: JsonSchema.Type | undefined;
  readonly filter: SchemaAST.Filter<never>;
};

const JSON_TYPE_OF: Readonly<Partial<Record<SchemaAST.AST["_tag"], JsonSchema.Type>>> = {
  String: "string",
  Arrays: "array",
};

const filtersUnder = (ast: SchemaAST.AST): ReadonlyArray<Constrained> => [
  ...filtersIn(ast.checks).map((filter) => ({ type: JSON_TYPE_OF[ast._tag], filter })),
  ...childrenOf(ast).flatMap(filtersUnder),
];

const contractFilters = (): ReadonlyArray<Constrained> =>
  [...shapesOf(ConsumerApi).values()].flatMap(({ request, responses }) =>
    [...request.values(), ...responses.values()].flatMap(filtersUnder),
  );

const isApproximate = (
  output: SchemaRepresentation.ToJsonSchema.CheckOutput,
): output is readonly [schema: JsonSchema.JsonSchema, approximate: true] => Array.isArray(output);

const copyOfContract = () => Bun.file(CONSUMER_API_OPENAPI_COPY).text();

const jsonSchemaWithPattern = (pattern: RegExp) =>
  JSON.stringify(Schema.toJsonSchemaDocument(Schema.String.check(Schema.isPattern(pattern))));

describe("契約から出した OpenAPI の写しは、.d.ts に出ない契約の変化を PR の diff に出す", () => {
  test("api/consumer-api.openapi.json は契約から出した OpenAPI と同じ (契約か effect の版を変えて違ったら、`bun run --cwd packages/auth-client api` で写しを更新する)", async () => {
    expect(await copyOfContract()).toBe(consumerApiOpenApi());
  });

  test("写しは事業所 id の正規表現、userIds の上限、利用者 id の長さ、NotSignedIn の 401 を持つ", async () => {
    const copy: unknown = JSON.parse(await copyOfContract());

    expect(copy).toMatchObject({
      paths: {
        [`${CONSUMER_API_PATH}/session`]: { get: { responses: { 401: {} } } },
        [`${CONSUMER_API_PATH}/check-memberships`]: {
          post: {
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    properties: {
                      companyId: { pattern: COMPANY_ID_PATTERN.source },
                      userIds: {
                        maxItems: MAX_CHECKED_USER_IDS,
                        items: { minLength: 1, maxLength: 64 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  });
});

const writtenOf = ({ type, filter }: Constrained) =>
  filter.annotations?.toJsonSchema?.({ type, schemas: [] });

describe("契約の check は、写しに正確に出る", () => {
  test("契約のどの check も、JSON Schema への写し方 (toJsonSchema) を持ち、近似でなく正確に写る", () => {
    const constrained = contractFilters();
    const inexactChecks = constrained
      .filter((each) => {
        const written = writtenOf(each);
        return written === undefined || isApproximate(written);
      })
      .map(({ filter }) => filter.annotations?.representation?.id);

    expect(constrained.length).toBeGreaterThan(0);
    expect(inexactChecks).toEqual([]);
  });

  test("契約の正規表現は flag を持たず、写しの pattern は検査する正規表現の source と同じ", () => {
    const patterns = contractFilters()
      .filter(({ filter }) => filter.annotations?.representation?.id === "effect/schema/isPattern")
      .map((each) => ({
        checked: each.filter.annotations?.representation?.payload,
        written: writtenOf(each),
      }));

    expect(patterns.length).toBeGreaterThan(0);
    for (const { checked, written } of patterns) {
      expect(checked).toMatchObject({ flags: "" });
      expect(written).toEqual({
        pattern: Predicate.hasProperty(checked, "source") ? checked.source : undefined,
      });
    }
  });

  test("effect の isPattern は u flag の無い正規表現を JSON Schema (OpenAPI の schema) に出さない (契約が写し方を上書きする理由)", () => {
    expect(jsonSchemaWithPattern(/^a$/)).not.toContain(`"pattern"`);
    expect(jsonSchemaWithPattern(/^a$/u)).toContain(`"pattern"`);
  });

  test("effect の isBetweenLength は文字列の最小の長さを半分に丸めた近似で JSON Schema に出す (契約が写し方を上書きする理由)", () => {
    const minLengthOf = (minimum: number) =>
      Schema.toJsonSchemaDocument(Schema.String.check(Schema.isBetweenLength(minimum, 64))).schema;

    expect(minLengthOf(2)).toMatchObject({ minLength: 1 });
  });
});
