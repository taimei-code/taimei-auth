import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
} from "effect/http-api";
import { ConsumerApi } from "../../src/consumer-api";
import {
  kindsOf,
  SUPPORTED_KINDS,
  type SupportedKind,
  type BreakingChange,
  breakingChangesBetween,
} from "../breaking-changes";
import {
  ACTIVE_REF,
  type Answers,
  BASE_ANSWERS,
  PROBE_NAMES,
  probesTalkingTo,
  READING_ANSWER,
} from "./oracle";
import {
  BASE_PARTS,
  contractOf,
  contractWithPingOf,
  type Parts,
  Unauthorized,
} from "./test-contract";

class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Unauthorized",
  {},
  { httpApiStatus: 403 },
) {}
class Revoked extends Schema.TaggedError<Revoked>()("Revoked", {}, { httpApiStatus: 401 }) {}
class UnauthorizedWithHint extends Schema.TaggedError<UnauthorizedWithHint>()(
  "Unauthorized",
  { hint: Schema.String },
  { httpApiStatus: 401 },
) {}
class Guard extends HttpApiMiddleware.Service<Guard>()("checks/Guard", {}) {}
class Locked extends Schema.TaggedError<Locked>()("Locked", {}, { httpApiStatus: 423 }) {}

type Verdict = "壊れる" | "壊れない";

type Fixture = {
  readonly name: string;
  readonly expected: Verdict;
  readonly change?: Partial<Parts>;
  readonly answers?: Partial<Answers>;
  readonly ping?: true;
};

const unauthorizedWith = (error: unknown): Partial<Answers> => ({
  "no-token": Effect.fail(error),
  "other-token": Effect.fail(error),
});

const readingAnswerWith = (change: Record<string, unknown>): Partial<Answers> => ({
  authorized: Effect.succeed({ ...READING_ANSWER, ...change }),
});

const { flagged: _removed, ...READING_WITHOUT_FLAG } = READING_ANSWER;

const SAME_CONTRACT: Fixture = { name: "同じ契約", expected: "壊れない" };

const OPTIONAL_FIELD_ADDED_TO_RESPONSE: Fixture = {
  name: "応答に optional の field を足す",
  expected: "壊れない",
  change: {
    readFields: { ...BASE_PARTS.readFields, locale: Schema.optional(Schema.String) },
  },
  answers: readingAnswerWith({ locale: "ja" }),
};

const FIELD_REMOVED: Fixture = {
  name: "応答の field を消す",
  expected: "壊れる",
  change: { readFields: {} },
  answers: { authorized: Effect.succeed(READING_WITHOUT_FLAG) },
};

const FIELD_TYPE_CHANGED: Fixture = {
  name: "応答の field の型を変える",
  expected: "壊れる",
  change: { readFields: { flagged: Schema.String } },
  answers: readingAnswerWith({ flagged: "no" }),
};

const FIELD_MADE_NULLABLE: Fixture = {
  name: "応答の field を null も取れるようにする",
  expected: "壊れる",
  change: { readFields: { flagged: Schema.NullOr(Schema.Boolean) } },
  answers: readingAnswerWith({ flagged: null }),
};

const FAILURE_FIELD_ADDED: Fixture = {
  name: "宣言した失敗に field を足す",
  expected: "壊れない",
  change: { failures: [UnauthorizedWithHint] },
  answers: unauthorizedWith(new UnauthorizedWithHint({ hint: "sign in" })),
};

const PAYLOAD_FIELD_REQUIRED: Fixture = {
  name: "要求に必須の field を足す",
  expected: "壊れる",
  change: { payloadFields: { requestedBy: Schema.String } },
};

const PAYLOAD_FIELD_OPTIONAL: Fixture = {
  name: "要求に optional の field を足す",
  expected: "壊れない",
  change: { payloadFields: { note: Schema.optional(Schema.String) } },
};

const HEADER_MADE_REQUIRED: Fixture = {
  name: "要求の header を必須にする",
  expected: "壊れる",
  change: { headers: { token: Schema.String } },
};

const ARRAY_LIMIT_LOWERED: Fixture = {
  name: "要求の制約を強める",
  expected: "壊れる",
  change: { maxIds: 1 },
};

const ARRAY_LIMIT_LOWERED_BY_ONE: Fixture = {
  name: "要求の配列の上限を 1 つだけ下げる",
  expected: "壊れる",
  change: { maxIds: BASE_PARTS.maxIds - 1 },
};

const ID_LENGTH_LIMIT_LOWERED: Fixture = {
  name: "要求の id の長さの上限を下げる",
  expected: "壊れる",
  change: { maxIdLength: 32 },
};

const FAILURE_STATUS_CHANGED: Fixture = {
  name: "宣言した失敗の status を変える",
  expected: "壊れる",
  change: { failures: [Forbidden] },
  answers: unauthorizedWith(new Forbidden()),
};

const LITERAL_ADDED: Fixture = {
  name: "literal を足す",
  expected: "壊れる",
  change: { level: Schema.Literals(["low", "mid", "high", "critical"]) },
  answers: readingAnswerWith({
    level: "critical",
  }),
};

const VARIANT_ADDED: Fixture = {
  name: "応答の union に variant を足す",
  expected: "壊れる",
  change: {
    answerVariants: [...BASE_PARTS.answerVariants, Schema.TaggedStruct("Suspended", {})],
  },
  answers: { removed: Effect.succeed({ _tag: "Suspended" }) },
};

const VARIANT_REMOVED: Fixture = {
  name: "応答の union から variant を消す",
  expected: "壊れない",
  change: { answerVariants: BASE_PARTS.answerVariants.slice(0, 2) },
  answers: { missing: Effect.succeed({ _tag: "Removed" }) },
};

const FAILURE_ADDED: Fixture = {
  name: "宣言した失敗を足す",
  expected: "壊れる",
  change: { failures: [Unauthorized, Locked] },
  answers: { "other-token": Effect.fail(new Locked()) },
};

const FAILURE_TAG_CHANGED: Fixture = {
  name: "宣言した失敗の tag を変える",
  expected: "壊れる",
  change: { failures: [Revoked] },
  answers: unauthorizedWith(new Revoked()),
};

const PATTERN_LOOSENED: Fixture = {
  name: "Ref の pattern をゆるめる",
  expected: "壊れる",
  change: { refPattern: /^ref_[A-Za-z0-9_-]{24,32}$/ },
  answers: readingAnswerWith({ current: { ref: `${ACTIVE_REF}extra` } }),
};

const PATTERN_TIGHTENED: Fixture = {
  name: "Ref の pattern を強める",
  expected: "壊れる",
  change: { refPattern: /^ref_[a-z0-9]{24}$/ },
};

const PATH_CHANGED: Fixture = {
  name: "endpoint の path を変える",
  expected: "壊れる",
  change: { readPath: "/reads" },
};

const ENDPOINT_ADDED: Fixture = { name: "endpoint を足す", expected: "壊れない", ping: true };

const FIXTURES_BY_KIND: {
  readonly [K in SupportedKind]: readonly [Fixture, ...Array<Fixture>];
} = {
  Arrays: [ARRAY_LIMIT_LOWERED, FIELD_REMOVED],
  Boolean: [FIELD_TYPE_CHANGED, FIELD_MADE_NULLABLE],
  Literal: [LITERAL_ADDED, VARIANT_ADDED],
  Null: [FIELD_MADE_NULLABLE],
  Objects: [FIELD_REMOVED, PAYLOAD_FIELD_OPTIONAL, PAYLOAD_FIELD_REQUIRED],
  String: [FIELD_TYPE_CHANGED, ID_LENGTH_LIMIT_LOWERED, PATTERN_LOOSENED, PATTERN_TIGHTENED],
  Union: [VARIANT_ADDED, VARIANT_REMOVED],
  "check effect/schema/isBetweenLength": [ID_LENGTH_LIMIT_LOWERED],
  "check effect/schema/isMaxLength": [ARRAY_LIMIT_LOWERED, ARRAY_LIMIT_LOWERED_BY_ONE],
  "check effect/schema/isPattern": [PATTERN_LOOSENED, PATTERN_TIGHTENED],
  "failure application/json": [
    FAILURE_ADDED,
    FAILURE_FIELD_ADDED,
    FAILURE_STATUS_CHANGED,
    FAILURE_TAG_CHANGED,
  ],
  "method GET": [SAME_CONTRACT, ENDPOINT_ADDED, PATH_CHANGED],
  "method POST": [PAYLOAD_FIELD_OPTIONAL, PAYLOAD_FIELD_REQUIRED],
  optional: [HEADER_MADE_REQUIRED, OPTIONAL_FIELD_ADDED_TO_RESPONSE],
  "payload application/json": [PAYLOAD_FIELD_OPTIONAL, PAYLOAD_FIELD_REQUIRED],
  "request headers": [HEADER_MADE_REQUIRED],
  "success application/json": [FIELD_REMOVED, FIELD_TYPE_CHANGED, LITERAL_ADDED],
};

const FIXTURES: ReadonlyArray<Fixture> = [
  ...new Set(SUPPORTED_KINDS.flatMap((kind) => FIXTURES_BY_KIND[kind])),
];

const partsOf = (fixture: Fixture): Parts => ({ ...BASE_PARTS, ...fixture.change });

const kindsOfFixture = (fixture: Fixture): ReadonlySet<string> => {
  const parts = partsOf(fixture);
  const headKinds = fixture.ping ? kindsOf(contractWithPingOf(parts)) : kindsOf(contractOf(parts));
  return new Set([...kindsOf(contractOf(BASE_PARTS)), ...headKinds]);
};

const verdictOf = (broken: boolean): Verdict => (broken ? "壊れる" : "壊れない");

const checkerBreaksOf = (fixture: Fixture) => {
  const parts = partsOf(fixture);
  const base = contractOf(BASE_PARTS);
  return Effect.runPromise(
    fixture.ping
      ? breakingChangesBetween(base, contractWithPingOf(parts))
      : breakingChangesBetween(base, contractOf(parts)),
  );
};

const oracleVerdictOf = async (fixture: Fixture): Promise<Verdict> => {
  const talking = await probesTalkingTo(
    { ...BASE_PARTS, ...fixture.change },
    { ...BASE_ANSWERS, ...fixture.answers },
  );
  return verdictOf(talking.length < PROBE_NAMES.length);
};

describe("契約の 2 つの版を当てて、base の client が変更後の server と話せなくなる変更を見つける", () => {
  test("base の client は、どの probe でも base の handler と話せる", async () => {
    expect(await probesTalkingTo(BASE_PARTS, BASE_ANSWERS)).toEqual(PROBE_NAMES);
  });

  test.each([...FIXTURES])("$expected: $name", async (fixture) => {
    const breaks = await checkerBreaksOf(fixture);

    expect({
      oracle: await oracleVerdictOf(fixture),
      checker: verdictOf(breaks.length > 0),
    }).toEqual({ oracle: fixture.expected, checker: fixture.expected });
  });
});

describe("fixture は、その fixture が置かれた種類の schema を使う契約を比べる", () => {
  test("どの種類の下の fixture も、base か変更後の契約にその種類を持つ", () => {
    const missing = SUPPORTED_KINDS.flatMap((kind) =>
      FIXTURES_BY_KIND[kind]
        .filter((fixture) => !kindsOfFixture(fixture).has(kind))
        .map((fixture) => `${kind}: ${fixture.name}`),
    );

    expect(missing).toEqual([]);
  });
});

describe("壊れは、何が起きたかを種類で返す", () => {
  const tagsOf = async (fixture: Fixture): Promise<ReadonlyArray<BreakingChange["_tag"]>> => {
    const breaks = await checkerBreaksOf(fixture);
    return breaks.map((found) => found._tag);
  };

  test("変更後の server が base の要求を拒む時は RequestRejected になる", async () => {
    expect(await tagsOf(HEADER_MADE_REQUIRED)).toEqual(["RequestRejected"]);
  });

  test("base の client が変更後の応答を読めない時は ResponseUnreadable になる", async () => {
    expect(await tagsOf(FIELD_REMOVED)).toEqual(["ResponseUnreadable"]);
  });

  test("base に無い status の応答が増えた時は UnknownResponse になる", async () => {
    expect(await tagsOf(FAILURE_ADDED)).toEqual(["UnknownResponse"]);
  });

  test("base の endpoint が変更後に無い時は EndpointMissing になる", async () => {
    expect(await tagsOf(PATH_CHANGED)).toEqual(["EndpointMissing"]);
  });
});

const checkAccepting = (...payloads: ReadonlyArray<Schema.Top>) =>
  HttpApi.make("payloads").add(
    HttpApiGroup.make("payloads").add(
      HttpApiEndpoint.post("check", "/check", { payload: payloads, success: Schema.Boolean }),
    ),
  );

const JSON_PAYLOAD = Schema.Struct({ ref: Schema.String });

const endpointAnswering = (success: Schema.Top) =>
  HttpApi.make("answers").add(
    HttpApiGroup.make("answers").add(HttpApiEndpoint.get("read", "/read", { success })),
  );

describe("対応表に無い schema の種類を使う契約は、比べずに UnsupportedKinds で判定できないと返す", () => {
  const unsupportedBy = <
    BaseGroups extends HttpApiGroup.Constraint,
    HeadGroups extends HttpApiGroup.Constraint,
  >(
    base: HttpApi.HttpApi<string, BaseGroups>,
    head: HttpApi.HttpApi<string, HeadGroups>,
  ) =>
    Effect.runPromise(
      breakingChangesBetween(base, head).pipe(
        Effect.flip,
        Effect.map((failure) => failure.kinds),
      ),
    );

  test("Schema.Number を使う契約は、種類 Number を持つ UnsupportedKinds を返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.Number),
      endpointAnswering(Schema.Number),
    );

    expect(kinds).toContain("Number");
  });

  test("base が対応する種類だけでも、変更後が対応しない種類を使えば UnsupportedKinds を返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.String),
      endpointAnswering(Schema.Number),
    );

    expect(kinds).toContain("Number");
  });

  test("対応しない種類は、base と変更後で重ならず、並べ替えた 1 つの一覧で返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.Number),
      endpointAnswering(
        Schema.Struct({ count: Schema.Number, pair: Schema.Tuple([Schema.String]) }),
      ),
    );

    expect(kinds).toEqual([...new Set(kinds)].sort());
    expect(kinds).toContain("tuple");
  });

  test("JSON 以外の content type の要求の本文を持つ契約は、判定できないと返す", async () => {
    const kinds = await unsupportedBy(
      checkAccepting(JSON_PAYLOAD),
      checkAccepting(JSON_PAYLOAD.pipe(HttpApiSchema.asFormUrlEncoded())),
    );

    expect(kinds).toEqual(["payload application/x-www-form-urlencoded"]);
  });

  test("middleware を持つ endpoint の契約は、判定できないと返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.String),
      HttpApi.make("answers").add(
        HttpApiGroup.make("answers").add(
          HttpApiEndpoint.get("read", "/read", { success: Schema.String }).middleware(Guard),
        ),
      ),
    );

    expect(kinds).toEqual(["middleware"]);
  });

  test("stream で答える endpoint の契約は、判定できないと返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.String),
      endpointAnswering(HttpApiSchema.StreamNdjson({ schema: Schema.String })),
    );

    expect(kinds).toEqual(["response outside reflect"]);
  });

  test("decode の option を annotation で決める契約は、判定できないと返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.String),
      endpointAnswering(Schema.String).annotate(HttpApi.SuccessParseOptions, {
        onExcessProperty: "error",
      }),
    );

    expect(kinds).toEqual([`annotation ${HttpApi.SuccessParseOptions.key}`]);
  });

  test("record の key の schema の制約も種類として数える", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.Record(Schema.String, Schema.String)),
      endpointAnswering(Schema.Record(Schema.String.check(Schema.isMinLength(3)), Schema.String)),
    );

    expect(kinds).toContain("check effect/schema/isMinLength");
  });

  test("JSON 以外の content type の応答を持つ契約は、判定できないと返す", async () => {
    const kinds = await unsupportedBy(
      endpointAnswering(Schema.String),
      endpointAnswering(Schema.String.pipe(HttpApiSchema.asText())),
    );

    expect(kinds).toEqual(["success text/plain"]);
  });
});

test("今の consumer の API 契約は、検査が対応する種類だけを使い、自分自身と比べて壊れが無い", async () => {
  expect(await Effect.runPromise(breakingChangesBetween(ConsumerApi, ConsumerApi))).toEqual([]);
});

describe("値を作らずに schema どうしを比べるので、値の範囲によらず判定する", () => {
  test("group と endpoint の名前を変えると、base の client が呼ぶ endpoint が無くなる", async () => {
    const named = (endpoint: string) =>
      HttpApi.make("names").add(
        HttpApiGroup.make("names").add(
          HttpApiEndpoint.get(endpoint, "/read", { success: Schema.String }),
        ),
      );

    const breaks = await Effect.runPromise(breakingChangesBetween(named("read"), named("fetch")));

    expect(breaks.map((found) => found._tag)).toEqual(["EndpointMissing"]);
  });

  test("書く側の literal が読む側の pattern に合えば、制約が同じでなくても読める", async () => {
    const breaks = await Effect.runPromise(
      breakingChangesBetween(
        endpointAnswering(Schema.String.check(Schema.isPattern(/^a+$/))),
        endpointAnswering(Schema.Literal("aaa")),
      ),
    );

    expect(breaks).toEqual([]);
  });

  test("record の値の型を変えると、base の client が応答を読めない", async () => {
    const breaks = await Effect.runPromise(
      breakingChangesBetween(
        endpointAnswering(Schema.Record(Schema.String, Schema.String)),
        endpointAnswering(Schema.Record(Schema.String, Schema.Boolean)),
      ),
    );

    expect(breaks.map((found) => found._tag)).toEqual(["ResponseUnreadable"]);
  });

  test("正規表現どうしの包含は判定できないので、要求の pattern はゆるめても壊れとして扱う", async () => {
    const withPattern = (pattern: RegExp) =>
      checkAccepting(Schema.Struct({ ref: Schema.String.check(Schema.isPattern(pattern)) }));

    const breaks = await Effect.runPromise(
      breakingChangesBetween(withPattern(/^a{3}$/), withPattern(/^a+$/)),
    );

    expect(breaks.map((found) => found._tag)).toEqual(["RequestRejected"]);
  });
});
