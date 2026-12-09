import { Arbitrary, Effect, Exit, Schema } from "effect";
import { HttpApi, type HttpApiGroup } from "effect/http-api";

const SAMPLES = 300;
const SEED = "poc-wire-compat";

type Shape = {
  readonly request: ReadonlyMap<string, Schema.Top>;
  readonly responses: ReadonlyMap<string, Schema.Top>;
};

const union = (schemas: ReadonlyArray<Schema.Top>): Schema.Top =>
  schemas.length === 1 ? (schemas[0] as Schema.Top) : Schema.Union(schemas);

type ServiceFree = Schema.Codec<unknown, unknown>;

const serviceFree = (schema: Schema.Top) => schema as ServiceFree;

const shapesOf = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyMap<string, Shape> => {
  const shapes = new Map<string, Shape>();
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, successes, errors }) => {
      const request = new Map<string, Schema.Top>();
      for (const part of ["params", "query", "headers"] as const) {
        const schema = endpoint[part];
        if (schema !== undefined) request.set(part, schema);
      }
      for (const [contentType, { schemas }] of endpoint.payload) {
        request.set(`payload ${contentType}`, union(schemas as ReadonlyArray<Schema.Top>));
      }
      const responses = new Map<string, Schema.Top>();
      for (const [status, schemas] of successes) responses.set(`成功 ${status}`, union(schemas));
      for (const [status, schemas] of errors) responses.set(`失敗 ${status}`, union(schemas));
      shapes.set(`${endpoint.method} ${endpoint.path}`, { request, responses });
    },
  });
  return shapes;
};

const firstRejected = (written: Schema.Top, read: Schema.Top) =>
  Effect.gen(function* () {
    const values = yield* Arbitrary.sampleEffect(Arbitrary.schema(written), {
      count: SAMPLES,
      seed: SEED,
    });
    const encode = Schema.encodeUnknownExit(Schema.toCodecJson(serviceFree(written)));
    const decode = Schema.decodeUnknownExit(Schema.toCodecJson(serviceFree(read)));
    for (const value of values) {
      const wire = encode(value);
      if (Exit.isFailure(wire)) continue;
      if (Exit.isFailure(decode(wire.value))) return JSON.stringify(wire.value);
    }
    return undefined;
  });

export const wireBreaks = <
  BaseId extends string,
  BaseGroups extends HttpApiGroup.Constraint,
  HeadId extends string,
  HeadGroups extends HttpApiGroup.Constraint,
>(
  base: HttpApi.HttpApi<BaseId, BaseGroups>,
  head: HttpApi.HttpApi<HeadId, HeadGroups>,
) =>
  Effect.gen(function* () {
    const breaks: Array<string> = [];
    const headShapes = shapesOf(head);
    for (const [endpoint, baseShape] of shapesOf(base)) {
      const headShape = headShapes.get(endpoint);
      if (headShape === undefined) {
        breaks.push(`${endpoint}: 変更後に無い`);
        continue;
      }
      for (const [part, headSchema] of headShape.request) {
        const baseSchema = baseShape.request.get(part) ?? Schema.Struct({});
        const rejected = yield* firstRejected(baseSchema, headSchema);
        if (rejected !== undefined) {
          breaks.push(`${endpoint}: 変更後の server が base の ${part} を拒む ${rejected}`);
        }
      }
      for (const [response, headSchema] of headShape.responses) {
        const baseSchema = baseShape.responses.get(response);
        if (baseSchema === undefined) {
          breaks.push(`${endpoint}: base の client が知らない応答 (${response})`);
          continue;
        }
        const rejected = yield* firstRejected(headSchema, baseSchema);
        if (rejected !== undefined) {
          breaks.push(`${endpoint}: base の client が ${response} を読めない ${rejected}`);
        }
      }
    }
    return breaks;
  });
