import { expect } from "bun:test";
import { Effect, Exit } from "effect";
import { dbSuite } from "../../__tests__/scenario";
import { seedUser, TestDb } from "../../__tests__/test-db";
import { membershipRepoWith, twoMeetOrBlock } from "../../__tests__/test-layers";
import { createSignupCompany } from "../create";

const PREFIX = "create-race-test-";
const { it } = dbSuite(PREFIX);

it("最初の事業所の登録を同時に 2 回送っても、できる事業所は 1 つで、もう片方は AlreadyExists", function* () {
  const db = yield* TestDb;
  const user = yield* seedUser("twice");
  const meet = yield* twoMeetOrBlock();
  const insertingTogether = membershipRepoWith((live) => ({
    countActiveMembershipsByUserId: (...args) =>
      live.countActiveMembershipsByUserId(...args).pipe(Effect.tap(() => meet(Effect.void))),
  }));

  const results = yield* Effect.forEach(
    ["first", "second"],
    (name) =>
      Effect.exit(
        createSignupCompany(user.id, { name: `${PREFIX}co-${name}`, orgCode: "PERSONAL" }),
      ),
    { concurrency: "unbounded" },
  ).pipe(Effect.provide(insertingTogether));

  const failed = results.filter(Exit.isFailure);
  expect(failed).toHaveLength(1);
  expect((yield* Effect.flip(failed[0] ?? Exit.void))._tag).toBe("AlreadyExists");
  expect(yield* db.readMemberships(user.id)).toHaveLength(1);
});
