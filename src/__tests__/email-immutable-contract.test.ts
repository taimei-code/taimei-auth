import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { ConsumerApi } from "@taimei-code/auth-client/consumer-api";
import { Effect } from "effect";
import { auth } from "../auth";
import { tryAuthApi } from "../errors";
import { createSessionFor } from "./session-helpers";
import { dbTest } from "./live-runner";
import { TestDb } from "./test-db";

const P = "email-immutable-";
const { run, cleanup } = dbTest(P);
const newEmail = `${P}new@example.com`;

const rejection = (call: () => Promise<unknown>) => tryAuthApi(call).pipe(Effect.flip);

const emailInDb = (userId: string) =>
  TestDb.use((db) => db.readUser(userId)).pipe(Effect.map((u) => u?.email));

describe("公開している経路からはメールアドレスを変更できない", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("/update-user に email を送ると拒否され、DB の email は変わらない", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("update"));
        const { headers } = yield* createSessionFor(user.id);

        const rejected = yield* rejection(() =>
          // @ts-expect-error email は better-auth の updateUser の入力に無い
          auth.api.updateUser({ headers, body: { email: newEmail } }),
        );

        expect(rejected.cause).toMatchObject({ body: { code: "EMAIL_CAN_NOT_BE_UPDATED" } });
        expect(yield* emailInDb(user.id)).toBe(user.email);
      }),
    ));

  test("/change-email は無効で、DB の email は変わらない", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("change"));
        const { headers } = yield* createSessionFor(user.id);

        const rejected = yield* rejection(() =>
          auth.api.changeEmail({ headers, body: { newEmail } }),
        );

        expect(rejected.cause).toMatchObject({ body: { code: "CHANGE_EMAIL_DISABLED" } });
        expect(yield* emailInDb(user.id)).toBe(user.email);
      }),
    ));

  test("consumer の API の endpoint は session と checkMemberships だけ (足す時は email を書き換えないか確かめ直す)", () => {
    const endpoints = Object.values(ConsumerApi.groups)
      .flatMap((group) => Object.values(group.endpoints))
      .map((endpoint) => `${endpoint.method} ${endpoint.path}`);

    expect(endpoints.toSorted()).toEqual([
      "GET /consumer-api/session",
      "POST /consumer-api/check-memberships",
    ]);
  });
});
