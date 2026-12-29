import { expect } from "bun:test";
import {
  answerOf,
  dbSuite,
  failed,
  post,
  respond,
  UNREADABLE_BODY,
  world,
} from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { spaEndpointTable } from "../../spa-contract-table";
import { buildAppAs, SAMPLE_PAYLOADS } from "./helpers";

const { it } = dbSuite("path-params-test-");
const sentry = recordSentry();

const UNREADABLE = [
  ["NUL を含む値", "a%00b"],
  ["router の既定の上限を 1 超えた 101 文字", "a".repeat(101)],
  ["5000 文字", "a".repeat(5000)],
  [
    "; を含む値 (Effect の router は既定で ; から後ろを query と読み、別の endpoint を動かす)",
    "a;b",
  ],
] as const;

const parametersOf = (path: string) => path.match(/:[A-Za-z]+/g) ?? [];

const cases = spaEndpointTable().flatMap((endpoint) =>
  parametersOf(endpoint.path).flatMap((parameter) =>
    UNREADABLE.map(
      ([name, value]) =>
        [
          `${endpoint.method} ${endpoint.path} の ${parameter} に${name}`,
          { endpoint, parameter, value },
        ] as const,
    ),
  ),
);

it.each(cases)(
  "%sを送ると、存在しない id と同じ、宣言した失敗で答える",
  function* ([, { endpoint, parameter, value }]) {
    const w = yield* world("owner");
    const send = (raw: string) =>
      respond(buildAppAs(w.owner), {
        method: endpoint.method === "GET" ? "GET" : "POST",
        path: endpoint.path
          .replace(parameter, raw)
          .replace(":companyId", w.co)
          .replace(/:[A-Za-z]+/g, "unknown-id"),
        body: SAMPLE_PAYLOADS[`${endpoint.method} ${endpoint.path}`],
      });

    const answer = yield* answerOf(yield* send(value));

    expect(answer).toEqual(yield* answerOf(yield* send("unknown-id")));
    const declared = [...endpoint.failures]
      .filter(([tag]) => tag === "Forbidden" || tag.startsWith("NotFound"))
      .map(([tag, status]) => failed(status, tag));
    expect(declared.filter((failure) => Bun.deepEquals(failure, answer))).toHaveLength(1);
    expect(sentry.exceptions).toEqual([]);
  },
);

it.each([
  ["事業所の切り替えの company_id", "/api/account/current-company", { company_id: "a\0b" }],
  ["招待の受諾の invitation_token", "/api/account/accept-invitation", { invitation_token: "a\0b" }],
  ["事業所の追加の name", "/api/account/companies/add", { name: "a\0b", org_code: "PERSONAL" }],
])("%sに NUL を含む値を送ると、DB に届く前に 400 で拒む", function* ([, path, body]) {
  const w = yield* world("owner");

  expect(yield* post(buildAppAs(w.owner), path, body)).toEqual(UNREADABLE_BODY);
  expect(sentry.exceptions).toEqual([]);
});
