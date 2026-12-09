import { Arbitrary, Effect, Exit, Schema } from "effect";
import { HttpApi, type HttpApiEndpoint, type HttpApiGroup } from "effect/http-api";

const SAMPLES = 300;
const SEED = "consumer-api-wire-compat";
const SIZE = 100;

type Schemas = ReadonlyMap<string, Schema.Top>;

type Shape = { readonly request: Schemas; readonly responses: Schemas };

type Finding = { readonly compared: number; readonly breaks: ReadonlyArray<string> };

type ServiceFree = Schema.Codec<unknown, unknown>;

const serviceFree = (schema: Schema.Top) => schema as ServiceFree;

const union = (schemas: ReadonlyArray<Schema.Top>): Schema.Top =>
  schemas.length === 1 ? (schemas[0] as Schema.Top) : Schema.Union(schemas);

const requestOf = (endpoint: HttpApiEndpoint.Top): Schemas =>
  new Map([
    ...(["params", "query", "headers"] as const).flatMap((part) => {
      const schema = endpoint[part];
      return schema === undefined ? [] : [[part, schema] as const];
    }),
    ...[...endpoint.payload].map(
      ([contentType, { schemas }]) =>
        [`payload ${contentType}`, union(schemas as ReadonlyArray<Schema.Top>)] as const,
    ),
  ]);

const responsesOf = (
  kind: string,
  byStatus: ReadonlyMap<number, ReadonlyArray<Schema.Top>>,
): ReadonlyArray<readonly [string, Schema.Top]> =>
  [...byStatus].map(([status, schemas]) => [`${kind} ${status}`, union(schemas)] as const);

const shapesOf = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyMap<string, Shape> => {
  const shapes = new Map<string, Shape>();
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, successes, errors }) => {
      shapes.set(`${endpoint.method} ${endpoint.path}`, {
        request: requestOf(endpoint),
        responses: new Map([...responsesOf("成功", successes), ...responsesOf("失敗", errors)]),
      });
    },
  });
  return shapes;
};

const firstUnreadable = Effect.fnUntraced(function* (
  written: Schema.Top,
  read: Schema.Top,
  breakOf: (wire: string) => string,
): Effect.fn.Return<Finding, Arbitrary.SampleError> {
  const values = yield* Arbitrary.sampleEffect(Arbitrary.schema(written), {
    count: SAMPLES,
    seed: SEED,
    size: SIZE,
  });
  const decode = Schema.decodeUnknownExit(Schema.toCodecJson(serviceFree(read)));
  const encode = Schema.encodeUnknownExit(Schema.toCodecJson(serviceFree(written)));
  const wires = values
    .map((value) => encode(value))
    .filter(Exit.isSuccess)
    .map((encoded) => encoded.value);
  if (wires.length === 0) return yield* Effect.die(new Error("比べた標本が 0 個"));
  const unreadable = wires.find((wire) => Exit.isFailure(decode(wire)));
  return {
    compared: wires.length,
    breaks: unreadable === undefined ? [] : [breakOf(JSON.stringify(unreadable))],
  };
});

const NOTHING_REQUIRED = Schema.Struct({});

const requestBreaks = (endpoint: string, base: Shape, head: Shape) =>
  [...head.request].map(([part, headSchema]) =>
    firstUnreadable(
      base.request.get(part) ?? NOTHING_REQUIRED,
      headSchema,
      (wire) => `${endpoint}: 変更後の server が base の ${part} を拒む ${wire}`,
    ),
  );

const responseBreaks = (endpoint: string, base: Shape, head: Shape) =>
  [...head.responses].map(([response, headSchema]) => {
    const baseSchema = base.responses.get(response);
    return baseSchema === undefined
      ? Effect.succeed<Finding>({
          compared: 0,
          breaks: [`${endpoint}: base の client が知らない応答 (${response})`],
        })
      : firstUnreadable(
          headSchema,
          baseSchema,
          (wire) => `${endpoint}: base の client が ${response} を読めない ${wire}`,
        );
  });

const endpointBreaks = (endpoint: string, base: Shape, head: Shape | undefined) =>
  head === undefined
    ? [Effect.succeed<Finding>({ compared: 0, breaks: [`${endpoint}: 変更後に無い`] })]
    : [...requestBreaks(endpoint, base, head), ...responseBreaks(endpoint, base, head)];

export const wireBreaks = <
  BaseId extends string,
  BaseGroups extends HttpApiGroup.Constraint,
  HeadId extends string,
  HeadGroups extends HttpApiGroup.Constraint,
>(
  base: HttpApi.HttpApi<BaseId, BaseGroups>,
  head: HttpApi.HttpApi<HeadId, HeadGroups>,
) => {
  const headShapes = shapesOf(head);
  return Effect.all(
    [...shapesOf(base)].flatMap(([endpoint, baseShape]) =>
      endpointBreaks(endpoint, baseShape, headShapes.get(endpoint)),
    ),
  ).pipe(
    Effect.map((findings) => ({
      breaks: findings.flatMap((finding) => finding.breaks),
      compared: findings.reduce((total, finding) => total + finding.compared, 0),
    })),
  );
};
