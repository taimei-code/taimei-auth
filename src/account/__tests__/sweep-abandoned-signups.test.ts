import { expect } from "bun:test";
import { Effect, Exit, Layer } from "effect";
import { dbSuite } from "../../__tests__/scenario";
import { createSessionFor } from "../../__tests__/session-helpers";
import { TestDb } from "../../__tests__/test-db";
import { storedSessionsOf } from "../../__tests__/test-ttl-store";
import { DbError } from "../../errors";
import { sweepAbandonedSignups } from "../sweep-abandoned-signups";
import { membershipRepoWith, userRepoWith } from "../../__tests__/test-layers";

const P = "sweep-test-";
const { it } = dbSuite(P);
const TTL_MS = 24 * 60 * 60 * 1000;

const seedSignedIn = Effect.fnUntraced(function* (suffix: string, createdAt: Date) {
  const db = yield* TestDb;
  const user = yield* db.seedUser(suffix, { createdAt });
  return { userId: user.id, token: (yield* createSessionFor(user.id)).token };
});

it.each([
  ["dry-run", false],
  ["実行", true],
])("%s は、24 時間より古く使える所属の無い user だけを対象にし、実行の時だけ user と session を消す", function* ([
  ,
  execute,
]) {
  const db = yield* TestDb;
  const old = new Date(Date.now() - 2 * TTL_MS);
  const orphan = yield* seedSignedIn("old-orphan", old);
  const stranded = yield* seedSignedIn("old-deleted-company", old);
  const recent = yield* seedSignedIn("recent", new Date());
  const member = yield* seedSignedIn("old-member", old);
  const deleted = yield* db.seedCompany("deleted");
  yield* db.seedMembership(stranded.userId, deleted, "OWNER");
  yield* db.markCompanyDeleted(deleted);
  yield* db.seedMembership(member.userId, yield* db.seedCompany("active"), "OWNER");

  const report = yield* sweepAbandonedSignups({ olderThanMs: TTL_MS, execute });

  expect(report.executed).toBe(execute);
  expect(report.deletedUserIds.filter((id) => id.startsWith(P)).sort()).toEqual(
    [orphan.userId, stranded.userId].sort(),
  );
  const sessions = [orphan, stranded, recent, member];
  const survives = [!execute, !execute, true, true];
  const users = yield* Effect.forEach(sessions, ({ userId }) => db.readUser(userId));
  expect(users.map((row) => row !== undefined)).toEqual(survives);
  expect(yield* storedSessionsOf(sessions)).toEqual(
    survives.map((live) => ({ session: live, index: live })),
  );
});

it("後の候補の tx が失敗しても、先に commit した user の削除と session の削除は残る", function* () {
  const db = yield* TestDb;
  const old = new Date(Date.now() - 2 * TTL_MS);
  const first = yield* seedSignedIn("first", old);
  const second = yield* seedSignedIn("second", old);
  const candidatesInOrder = userRepoWith(() => ({
    findAbandonedSignupUserIds: () => Effect.succeed([first.userId, second.userId]),
  }));
  const failingForSecond = membershipRepoWith((live) => ({
    countActiveMembershipsByUserId: (userId, tx) =>
      userId === second.userId
        ? new DbError({ cause: "db down" })
        : live.countActiveMembershipsByUserId(userId, tx),
  }));

  const exit = yield* Effect.exit(
    sweepAbandonedSignups({ olderThanMs: TTL_MS, execute: true }).pipe(
      Effect.provide(Layer.mergeAll(candidatesInOrder, failingForSecond)),
    ),
  );

  expect(Exit.isFailure(exit)).toBe(true);
  expect(yield* db.readUser(first.userId)).toBeUndefined();
  expect(yield* storedSessionsOf([first])).toEqual([{ session: false, index: false }]);
});
