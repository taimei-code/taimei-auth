import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { UnknownRecord } from "../../__tests__/config-invariant-helpers";
import { Effect, Schema } from "effect";
import type { Hono } from "hono";
import { dbTest } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { buildTestApp, requestApp, responseJson } from "./helpers";

const CompanyCreated = Schema.Struct({ membership: Schema.Struct({ role: Schema.String }) });

const P = "dus-test-";
const { run, cleanup } = dbTest(P);

const postCompany = (app: Hono) =>
  requestApp(app, "/api/account/companies", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `${P}co-first`, org_code: "PERSONAL" }),
  });

describe("削除済み user の session actor (session は退会の commit 後に消すので、削除が失敗すると TTL store に残る)", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("user 行が存在しない actor の事業所作成は 401 (FK 500 にしない)", () =>
    run(
      Effect.gen(function* () {
        const ghost = { id: `${P}u-ghost`, email: `${P}ghost@example.com` };
        const res = yield* postCompany(buildTestApp(ghost));

        expect(res.status).toBe(401);
        expect(yield* responseJson(res, UnknownRecord)).toEqual({ _tag: "Unauthorized" });
      }),
    ));

  test("user 行が存在する actor の事業所作成は従来どおり成功する", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("alive");

        const res = yield* postCompany(buildTestApp(actor));

        expect(res.status).toBe(200);
        const body = yield* responseJson(res, CompanyCreated);
        expect(body.membership.role).toBe("OWNER");
      }),
    ));
});
