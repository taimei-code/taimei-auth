import { afterEach, expect, setSystemTime, spyOn } from "bun:test";
import { Deferred, Effect, Schema } from "effect";
import { auth } from "../auth";
import { AuthApi } from "../auth-service";
import { consumerSessionOf } from "../membership/consumer-session";
import type { SessionTokenKey } from "../ttl-key";
import { withSpy } from "./live-runner";
import { dbSuite } from "./scenario";
import { callAuth, createSessionFor, sessionUserIdOf, type TestSession } from "./session-helpers";
import { seedUser } from "./test-db";
import { betterAuthKeyOf, sessionTokenKeyOf, testKvStore, testTtlStore } from "./test-ttl-store";

const { it } = dbSuite("session-race-test-");
afterEach(() => {
  setSystemTime();
});

const DAY_MS = 24 * 60 * 60 * 1000;

const decodeCopy = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      session: Schema.Struct({ expiresAt: Schema.String }),
      user: Schema.Struct({ name: Schema.String }),
    }),
  ),
);

const holdFirstWriteOf = Effect.fnUntraced(function* (isHeld: (key: SessionTokenKey) => boolean) {
  const reached = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const context = yield* Effect.context();
  const live = testTtlStore.writeSession;
  let first = true;
  const holdFirstWrite = () =>
    spyOn(testTtlStore, "writeSession").mockImplementation(async (key, value, ttl) => {
      if (first && isHeld(key)) {
        first = false;
        await Effect.runPromiseWith(context)(
          Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release))),
        );
      }
      return live(key, value, ttl);
    });
  return <A, E, R, B, E2, R2>(held: Effect.Effect<A, E, R>, meanwhile: Effect.Effect<B, E2, R2>) =>
    withSpy(holdFirstWrite, () =>
      Effect.all(
        [
          held,
          Deferred.await(reached).pipe(
            Effect.andThen(meanwhile),
            Effect.ensuring(Deferred.succeed(release, undefined)),
          ),
        ],
        { concurrency: "unbounded" },
      ),
    );
});

const snapshotOf = (session: TestSession) =>
  AuthApi.use((authApi) => authApi.getSession(session.headers)).pipe(
    Effect.map((found) => found?.user),
  );

const saveProfile = (session: TestSession, changes: { name?: string; image?: string }) =>
  callAuth("update-user", session.headers, changes).pipe(
    Effect.tap((response) => Effect.sync(() => expect(response.status).toBe(200))),
  );

it("失効させる session が名前の変更を送っている途中でも、ほかの session の失効の後に、その session は有効に戻らない", function* () {
  const user = yield* seedUser("revoked");
  const mine = yield* createSessionFor(user.id);
  const other = yield* createSessionFor(user.id);
  const heldKey = sessionTokenKeyOf(other.token);
  const whileWriteBackIsHeld = yield* holdFirstWriteOf((key) => key === heldKey);

  yield* whileWriteBackIsHeld(
    saveProfile(other, { name: "Renamed" }),
    AuthApi.use((authApi) => authApi.revokeOtherSessions(mine.headers)),
  );

  expect(yield* sessionUserIdOf(mine.headers)).toBe(user.id);
  expect(yield* sessionUserIdOf(other.headers)).toBeUndefined();
});

it("名前と写真を同時に保存して、写しが入れ替わって届いても、session の写しにも consumer app にも、両方の変更が残る", function* () {
  const user = yield* seedUser("profile");
  const session = yield* createSessionFor(user.id);
  const whileFirstSaveIsHeld = yield* holdFirstWriteOf(() => true);

  yield* whileFirstSaveIsHeld(
    saveProfile(session, { name: "Renamed" }),
    saveProfile(session, { image: "https://example.com/avatar.png" }),
  );

  const saved = { name: "Renamed", image: "https://example.com/avatar.png" };
  expect(yield* snapshotOf(session)).toMatchObject(saved);
  expect((yield* consumerSessionOf(session.headers)).user).toMatchObject(saved);
});

it("名前の保存が書き戻す前に session の期限が延びても、延びた期限と新しい名前の両方が残る", function* () {
  const user = yield* seedUser("refresh-while-saving");
  const session = yield* createSessionFor(user.id);
  const whileSaveIsHeld = yield* holdFirstWriteOf(() => true);

  const refreshTwoDaysLater = Effect.suspend(() => {
    setSystemTime(new Date(Date.now() + 2 * DAY_MS));
    return snapshotOf(session);
  });

  yield* whileSaveIsHeld(saveProfile(session, { name: "Renamed" }), refreshTwoDaysLater);

  const stored = decodeCopy(testKvStore.get(sessionTokenKeyOf(session.token)));
  expect(stored.user.name).toBe("Renamed");
  expect(Date.parse(stored.session.expiresAt) - Date.now()).toBeGreaterThan(6 * DAY_MS);
});

it("ログインと名前の保存が重なっても、ログインした session は consumer app から見て切れない", function* () {
  const user = yield* seedUser("login-while-saving");
  const saving = yield* createSessionFor(user.id);
  const whileLoginIsHeld = yield* holdFirstWriteOf(() => true);

  const [loggedIn] = yield* whileLoginIsHeld(
    createSessionFor(user.id),
    saveProfile(saving, { name: "Renamed" }),
  );

  expect((yield* snapshotOf(loggedIn))?.name).not.toBe("Renamed");
  expect((yield* consumerSessionOf(loggedIn.headers)).user.name).toBe("Renamed");
});

it("最後の session を終える途中で作った session も、session の一覧に出る", function* () {
  const user = yield* seedUser("listed");
  const last = yield* createSessionFor(user.id);
  const listKey = betterAuthKeyOf(`active-sessions-${user.id}`);
  const reached = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const context = yield* Effect.context();
  const live = testTtlStore.get;
  let listReads = 0;
  const holdAfterFirstListRead = () =>
    spyOn(testTtlStore, "get").mockImplementation(async (key) => {
      const value = await live(key);
      if (key === listKey && listReads++ === 0) {
        await Effect.runPromiseWith(context)(
          Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release))),
        );
      }
      return value;
    });

  const [, fresh] = yield* withSpy(holdAfterFirstListRead, () =>
    Effect.all(
      [
        AuthApi.use((authApi) => authApi.signOut(last.headers)),
        Deferred.await(reached).pipe(
          Effect.andThen(createSessionFor(user.id)),
          Effect.ensuring(Deferred.succeed(release, undefined)),
        ),
      ],
      { concurrency: "unbounded" },
    ),
  );

  const listed = yield* Effect.promise(() => auth.api.listSessions({ headers: fresh.headers }));
  expect(listed.map(({ token }) => token)).toEqual([fresh.token]);
});
