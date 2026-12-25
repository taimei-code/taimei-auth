import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Hono } from "hono";
import { auth } from "../auth";
import { tryAuthApi } from "../errors";
import { mountConsumerApi } from "../handlers/consumer-http-api";
import { createSessionFor } from "./session-helpers";
import { dbSuite } from "./scenario";
import { seedUser, TestDb } from "./test-db";

const P = "email-immutable-";
const { it } = dbSuite(P);
const newEmail = `${P}new@example.com`;

const ATTEMPTS = [
  [
    "/update-user に email を送ると拒否され、DB の email は変わらない",
    "EMAIL_CAN_NOT_BE_UPDATED",
    (headers: Headers) =>
      // @ts-expect-error email は better-auth の updateUser の入力に無い
      auth.api.updateUser({ headers, body: { email: newEmail } }),
  ],
  [
    "/change-email は無効で、DB の email は変わらない",
    "CHANGE_EMAIL_DISABLED",
    (headers: Headers) => auth.api.changeEmail({ headers, body: { newEmail } }),
  ],
] as const;

describe("公開している経路からはメールアドレスを変更できない", () => {
  it.each(ATTEMPTS)("%s", function* ([, code, change]) {
    const user = yield* seedUser("change");
    const { headers } = yield* createSessionFor(user.id);

    const rejected = yield* Effect.flip(tryAuthApi((): Promise<unknown> => change(headers)));

    expect(rejected.cause).toMatchObject({ body: { code } });
    expect((yield* TestDb.use((db) => db.readUser(user.id)))?.email).toBe(user.email);
  });

  test("consumer の API の endpoint は session と checkMemberships だけ (足す時は email を書き換えないか確かめ直す)", () => {
    const app = new Hono();
    mountConsumerApi(app);
    const endpoints = app.routes.map((route) => `${route.method} ${route.path}`);

    expect(endpoints.toSorted()).toEqual([
      "GET /consumer-api/session",
      "POST /consumer-api/check-memberships",
    ]);
  });
});
