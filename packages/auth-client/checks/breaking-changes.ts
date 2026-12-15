import { Effect, Predicate, Schema, SchemaAST } from "effect";
import { HttpApi, type HttpApiEndpoint, type HttpApiGroup, HttpApiSchema } from "effect/http-api";

export type BreakingChange =
  | {
      readonly _tag: "RequestRejected";
      readonly endpoint: string;
      readonly problems: ReadonlyArray<string>;
    }
  | {
      readonly _tag: "ResponseUnreadable";
      readonly endpoint: string;
      readonly problems: ReadonlyArray<string>;
    }
  | { readonly _tag: "UnknownResponse"; readonly endpoint: string; readonly response: string }
  | { readonly _tag: "EndpointMissing"; readonly endpoint: string };

class UnsupportedKinds extends Schema.TaggedError<UnsupportedKinds>()("UnsupportedKinds", {
  kinds: Schema.Array(Schema.String),
}) {}

export const SUPPORTED_KINDS = [
  "Arrays",
  "Boolean",
  "Literal",
  "Null",
  "Objects",
  "String",
  "Union",
  "check effect/schema/isBetweenLength",
  "check effect/schema/isMaxLength",
  "check effect/schema/isPattern",
  "failure application/json",
  "method GET",
  "method POST",
  "optional",
  "payload application/json",
  "request headers",
  "success application/json",
] as const;

export type SupportedKind = (typeof SUPPORTED_KINDS)[number];

const SUPPORTED_KIND_SET: ReadonlySet<string> = new Set(SUPPORTED_KINDS);

export const filtersIn = (
  checks: SchemaAST.Checks | undefined,
): ReadonlyArray<SchemaAST.Filter<never>> =>
  (checks ?? []).flatMap((check) =>
    check._tag === "FilterGroup" ? filtersIn(check.checks) : [check],
  );

const idOf = (check: SchemaAST.Filter<never>) => check.annotations?.representation?.id ?? "unnamed";

const checkKindsOf = (checks: SchemaAST.Checks | undefined): ReadonlyArray<string> =>
  filtersIn(checks).map((check) => `check ${idOf(check)}`);

export const childrenOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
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
    case "Declaration":
      return ast.typeParameters;
    default:
      return [];
  }
};

const isTuple = (ast: SchemaAST.AST) =>
  ast._tag === "Arrays" && (ast.elements.length > 0 || ast.rest.length !== 1);

const encodedKindsOf = (ast: SchemaAST.AST): ReadonlyArray<string> => [
  isTuple(ast) ? "tuple" : ast._tag,
  ...(SchemaAST.isOptional(ast) ? ["optional"] : []),
  ...checkKindsOf(ast.checks),
  ...childrenOf(ast).flatMap(encodedKindsOf),
];

const astKindsOf = (ast: SchemaAST.AST) => encodedKindsOf(SchemaAST.toEncoded(ast));

const PARSE_OPTION_ANNOTATIONS = [
  HttpApi.ParseOptions,
  HttpApi.ParamsParseOptions,
  HttpApi.QueryParseOptions,
  HttpApi.HeadersParseOptions,
  HttpApi.PayloadParseOptions,
  HttpApi.SuccessParseOptions,
  HttpApi.ErrorParseOptions,
];

type Reflected = Parameters<Parameters<typeof HttpApi.reflect>[1]["onEndpoint"]>[0];

type ByStatus = Reflected["successes"];

const countOf = (byStatus: ByStatus) =>
  [...byStatus.values()].reduce((total, schemas) => total + schemas.length, 0);

const declarationKindsOf = ({
  endpoint,
  successes,
  errors,
  middleware,
  mergedAnnotations,
}: Reflected) => [
  `method ${endpoint.method}`,
  ...(middleware.size > 0 ? ["middleware"] : []),
  ...(countOf(successes) < endpoint.success.size || countOf(errors) < endpoint.error.size
    ? ["response outside reflect"]
    : []),
  ...PARSE_OPTION_ANNOTATIONS.filter((annotation) =>
    mergedAnnotations.mapUnsafe.has(annotation.key),
  ).map((annotation) => `annotation ${annotation.key}`),
];

const requestKindsOf = (endpoint: HttpApiEndpoint.Top) => [
  ...(["params", "query", "headers"] as const).flatMap((part) => {
    const schema = endpoint[part];
    return schema === undefined ? [] : [`request ${part}`, ...astKindsOf(schema.ast)];
  }),
  ...[...endpoint.payload].flatMap(([contentType, { schemas }]) => [
    `payload ${contentType}`,
    ...schemas.flatMap((schema) => astKindsOf(schema.ast)),
  ]),
];

const responseKindsOf = (kind: "success" | "failure", byStatus: ByStatus) =>
  [...byStatus.values()]
    .flat()
    .flatMap((schema) => [
      `${kind} ${HttpApiSchema.getResponseEncodingSchema(schema).contentType}`,
      ...astKindsOf(schema.ast),
    ]);

export const kindsOf = <Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<string, Groups>,
): ReadonlySet<string> => {
  const kinds: Array<string> = [];
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: (reflected) => {
      kinds.push(
        ...declarationKindsOf(reflected),
        ...requestKindsOf(reflected.endpoint),
        ...responseKindsOf("success", reflected.successes),
        ...responseKindsOf("failure", reflected.errors),
      );
    },
  });
  return new Set(kinds);
};

const refuseUnsupportedKinds = <
  BaseGroups extends HttpApiGroup.Constraint,
  HeadGroups extends HttpApiGroup.Constraint,
>(
  base: HttpApi.HttpApi<string, BaseGroups>,
  head: HttpApi.HttpApi<string, HeadGroups>,
): Effect.Effect<void, UnsupportedKinds> => {
  const unsupported = [...new Set([...kindsOf(base), ...kindsOf(head)])]
    .filter((kind) => !SUPPORTED_KIND_SET.has(kind))
    .sort();
  return unsupported.length === 0
    ? Effect.void
    : Effect.fail(new UnsupportedKinds({ kinds: unsupported }));
};

type Filter = { readonly id: string; readonly payload: unknown };

const filtersOf = (checks: SchemaAST.Checks | undefined): ReadonlyArray<Filter> =>
  filtersIn(checks).map((check) => ({
    id: idOf(check),
    payload: check.annotations?.representation?.payload,
  }));

const LENGTH_CHECKS: ReadonlySet<string> = new Set([
  "effect/schema/isMaxLength",
  "effect/schema/isBetweenLength",
]);

const numberIn = (payload: unknown, key: string) => {
  const value: unknown = Predicate.hasProperty(payload, key) ? payload[key] : undefined;
  return typeof value === "number" ? value : undefined;
};

const lengthRangeOf = (ast: SchemaAST.AST): readonly [number, number] =>
  ast._tag === "Literal" && typeof ast.literal === "string"
    ? [ast.literal.length, ast.literal.length]
    : filtersOf(ast.checks).reduce<readonly [number, number]>(
        ([min, max], { payload }) => [
          Math.max(min, numberIn(payload, "minimum") ?? 0),
          Math.min(max, numberIn(payload, "maximum") ?? numberIn(payload, "maxLength") ?? Infinity),
        ],
        [0, Infinity],
      );

const lengthProblems = (reader: SchemaAST.AST, writer: SchemaAST.AST, path: string) => {
  if (!filtersOf(reader.checks).some(({ id }) => LENGTH_CHECKS.has(id))) return [];
  const [readerMin, readerMax] = lengthRangeOf(reader);
  const [writerMin, writerMax] = lengthRangeOf(writer);
  return writerMin < readerMin || writerMax > readerMax
    ? [`${path}: 長さ ${writerMin}..${writerMax} を ${readerMin}..${readerMax} で受ける`]
    : [];
};

const literalSatisfies = (writer: SchemaAST.AST, { id, payload }: Filter) => {
  if (id !== "effect/schema/isPattern" || writer._tag !== "Literal") return false;
  const source: unknown = Predicate.hasProperty(payload, "source") ? payload.source : undefined;
  const flags: unknown = Predicate.hasProperty(payload, "flags") ? payload.flags : undefined;
  return (
    typeof source === "string" &&
    typeof flags === "string" &&
    typeof writer.literal === "string" &&
    new RegExp(source, flags).test(writer.literal)
  );
};

const sameFilterProblems = (reader: SchemaAST.AST, writer: SchemaAST.AST, path: string) =>
  filtersOf(reader.checks)
    .filter(({ id }) => !LENGTH_CHECKS.has(id))
    .filter((filter) => !literalSatisfies(writer, filter))
    .filter(
      (filter) =>
        !filtersOf(writer.checks).some(
          (candidate) =>
            candidate.id === filter.id &&
            JSON.stringify(candidate.payload) === JSON.stringify(filter.payload),
        ),
    )
    .map(({ id }) => `${path}: 制約 ${id} が同じでない`);

const LEAVES: ReadonlySet<string> = new Set(["String", "Boolean", "Null", "Undefined"]);

const literalFits = (reader: SchemaAST.AST, writer: SchemaAST.Literal) =>
  reader._tag === "Literal"
    ? reader.literal === writer.literal
    : typeof writer.literal === reader._tag.toLowerCase();

const accepts = (
  reader: SchemaAST.AST,
  writer: SchemaAST.AST,
  path: string,
): ReadonlyArray<string> => {
  if (writer._tag === "Union") {
    return writer.types.flatMap((member) => accepts(reader, member, path));
  }
  if (reader._tag === "Union") {
    return reader.types.some((member) => accepts(member, writer, path).length === 0)
      ? []
      : [`${path}: どの形でも ${writer._tag} を読めない`];
  }
  const shape = shapeProblems(reader, writer, path);
  return shape.length > 0
    ? shape
    : [...lengthProblems(reader, writer, path), ...sameFilterProblems(reader, writer, path)];
};

const shapeProblems = (
  reader: SchemaAST.AST,
  writer: SchemaAST.AST,
  path: string,
): ReadonlyArray<string> => {
  if (writer._tag === "Literal") {
    return literalFits(reader, writer)
      ? []
      : [`${path}: 値 ${JSON.stringify(writer.literal)} を読めない`];
  }
  if (reader._tag === "Objects" && writer._tag === "Objects") {
    return objectProblems(reader, writer, path);
  }
  if (reader._tag === "Arrays" && writer._tag === "Arrays") {
    return arrayProblems(reader, writer, path);
  }
  return LEAVES.has(reader._tag) && reader._tag === writer._tag
    ? []
    : [`${path}: ${writer._tag} を ${reader._tag} で読む`];
};

const arrayProblems = (reader: SchemaAST.Arrays, writer: SchemaAST.Arrays, path: string) => {
  const [readerItem] = reader.rest;
  const [writerItem] = writer.rest;
  return reader.elements.length > 0 ||
    writer.elements.length > 0 ||
    readerItem === undefined ||
    writerItem === undefined
    ? [`${path}: tuple の形を比べられない`]
    : accepts(readerItem, writerItem, `${path}[]`);
};

const objectProblems = (
  reader: SchemaAST.Objects,
  writer: SchemaAST.Objects,
  path: string,
): ReadonlyArray<string> => [
  ...reader.propertySignatures.flatMap((property) => {
    const name = `${path}.${String(property.name)}`;
    const written = writer.propertySignatures.find(({ name }) => name === property.name);
    if (written === undefined) {
      return SchemaAST.isOptional(property.type) ? [] : [`${name}: 必須の field が無い`];
    }
    return SchemaAST.isOptional(written.type) && !SchemaAST.isOptional(property.type)
      ? [`${name}: 必須の field が無いことがある`]
      : accepts(property.type, written.type, name);
  }),
  ...recordProblems(reader, writer, path),
];

const recordProblems = (reader: SchemaAST.Objects, writer: SchemaAST.Objects, path: string) =>
  reader.indexSignatures.length !== writer.indexSignatures.length
    ? [`${path}: record の形が変わった`]
    : reader.indexSignatures.flatMap((index, position) => {
        const written = writer.indexSignatures[position];
        return written === undefined
          ? []
          : [
              ...accepts(index.parameter, written.parameter, `${path}{key}`),
              ...accepts(index.type, written.type, `${path}{value}`),
            ];
      });

const encodedAstOf = (schemas: readonly [Schema.Top, ...Array<Schema.Top>]) =>
  SchemaAST.toEncoded(schemas.length === 1 ? schemas[0].ast : Schema.Union(schemas).ast);

const NOTHING_SENT = encodedAstOf([Schema.Struct({})]);

type Shape = {
  readonly request: ReadonlyMap<string, SchemaAST.AST>;
  readonly responses: ReadonlyMap<string, SchemaAST.AST>;
};

const requestOf = (endpoint: HttpApiEndpoint.Top): Shape["request"] =>
  new Map([
    ...(["params", "query", "headers"] as const).flatMap((part) => {
      const schema = endpoint[part];
      return schema === undefined ? [] : [[part, encodedAstOf([schema])] as const];
    }),
    ...[...endpoint.payload].map(
      ([contentType, { schemas }]) => [`payload ${contentType}`, encodedAstOf(schemas)] as const,
    ),
  ]);

const responsesOf = (kind: "success" | "failure", byStatus: ByStatus) =>
  [...byStatus].map(([status, schemas]) => [`${kind} ${status}`, encodedAstOf(schemas)] as const);

export const shapesOf = <Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<string, Groups>,
): ReadonlyMap<string, Shape> => {
  const shapes = new Map<string, Shape>();
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ group, endpoint, successes, errors }) => {
      shapes.set(`${group.identifier}.${endpoint.identifier} ${endpoint.method} ${endpoint.path}`, {
        request: requestOf(endpoint),
        responses: new Map([
          ...responsesOf("success", successes),
          ...responsesOf("failure", errors),
        ]),
      });
    },
  });
  return shapes;
};

const endpointBreaks = (
  endpoint: string,
  base: Shape,
  head: Shape | undefined,
): ReadonlyArray<BreakingChange> => {
  if (head === undefined) return [{ _tag: "EndpointMissing", endpoint }];
  const rejected = [...head.request].flatMap(([part, headAst]) =>
    accepts(headAst, base.request.get(part) ?? NOTHING_SENT, part),
  );
  const unreadable = [...head.responses].flatMap(([response, headAst]) => {
    const baseAst = base.responses.get(response);
    return baseAst === undefined ? [] : accepts(baseAst, headAst, response);
  });
  return [
    ...(rejected.length > 0
      ? [{ _tag: "RequestRejected" as const, endpoint, problems: rejected }]
      : []),
    ...(unreadable.length > 0
      ? [{ _tag: "ResponseUnreadable" as const, endpoint, problems: unreadable }]
      : []),
    ...[...head.responses.keys()]
      .filter((response) => !base.responses.has(response))
      .map((response) => ({ _tag: "UnknownResponse" as const, endpoint, response })),
  ];
};

export const breakingChangesBetween = <
  BaseGroups extends HttpApiGroup.Constraint,
  HeadGroups extends HttpApiGroup.Constraint,
>(
  base: HttpApi.HttpApi<string, BaseGroups>,
  head: HttpApi.HttpApi<string, HeadGroups>,
) =>
  refuseUnsupportedKinds(base, head).pipe(
    Effect.map(() => {
      const headShapes = shapesOf(head);
      return [...shapesOf(base)].flatMap(([endpoint, shape]) =>
        endpointBreaks(endpoint, shape, headShapes.get(endpoint)),
      );
    }),
  );
