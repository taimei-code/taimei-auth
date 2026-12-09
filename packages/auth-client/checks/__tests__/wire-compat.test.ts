import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { wireBreaks } from "../wire-compat";

class Missing extends Schema.TaggedError<Missing>()("Missing", {}, { httpApiStatus: 404 }) {}
class Gone extends Schema.TaggedError<Gone>()("Gone", {}, { httpApiStatus: 410 }) {}

type Fixture = {
  readonly path: `/${string}`;
  readonly query: Schema.Struct.Fields;
  readonly item: Schema.Struct.Fields;
  readonly error: Schema.Top;
};

const BASE: Fixture = {
  path: "/things",
  query: { name: Schema.String },
  item: { id: Schema.String, kind: Schema.Literals(["A", "B"]) },
  error: Missing,
};

const apiOf = (change: Partial<Fixture>) => {
  const { path, query, item, error } = { ...BASE, ...change };
  return HttpApi.make("things").add(
    HttpApiGroup.make("things").add(
      HttpApiEndpoint.get("find", path, { query, success: Schema.Struct(item), error }),
    ),
  );
};

const breaksOf = (change: Partial<Fixture>) =>
  Effect.runPromise(wireBreaks(apiOf({}), apiOf(change))).then(({ breaks }) => breaks.length > 0);

describe("契約の 2 つの版を当てて、base の client が変更後の server と話せなくなる変更を見つける", () => {
  test.each<readonly [string, Partial<Fixture>]>([
    ["同じ契約", {}],
    [
      "応答に optional の field を足す",
      { item: { ...BASE.item, note: Schema.optional(Schema.String) } },
    ],
    [
      "要求に optional の field を足す",
      { query: { ...BASE.query, limit: Schema.optional(Schema.String) } },
    ],
    ["応答の literal を減らす", { item: { ...BASE.item, kind: Schema.Literals(["A"]) } }],
  ])("壊れない: %s", async (_label, change) => {
    expect(await breaksOf(change)).toBe(false);
  });

  test.each<readonly [string, Partial<Fixture>]>([
    ["応答の field を消す", { item: { id: Schema.String } }],
    ["応答の literal を足す", { item: { ...BASE.item, kind: Schema.Literals(["A", "B", "C"]) } }],
    ["要求に必須の field を足す", { query: { ...BASE.query, limit: Schema.String } }],
    ["要求の制約を強める", { query: { name: Schema.String.check(Schema.isMaxLength(1)) } }],
    ["宣言した失敗の status を変える", { error: Gone }],
    ["path を変える", { path: "/items" }],
  ])("壊れる: %s", async (_label, change) => {
    expect(await breaksOf(change)).toBe(true);
  });
});
