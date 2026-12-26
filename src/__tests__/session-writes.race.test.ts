import { expect, spyOn } from "bun:test";
import { Deferred, Effect } from "effect";
import { auth } from "../auth";
import { AuthApi } from "../auth-service";
import { withSpy } from "./live-runner";
import { dbSuite } from "./scenario";
import { callAuth, createSessionFor, sessionUserIdOf } from "./session-helpers";
import { seedUser } from "./test-db";
import { betterAuthKeyOf, sessionTokenKeyOf, testTtlStore } from "./test-ttl-store";

const { it } = dbSuite("session-race-test-");

it("失効させる session が名前の変更を送っている途中でも、ほかの session の失効の後に、その session は有効に戻らない", function* () {
  const user = yield* seedUser("revoked");
  const mine = yield* createSessionFor(user.id);
  const other = yield* createSessionFor(user.id);
  const heldKey = sessionTokenKeyOf(other.token);
  const reached = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const context = yield* Effect.context();
  const live = testTtlStore.writeSession;
  const holdWriteBack = () =>
    spyOn(testTtlStore, "writeSession").mockImplementation(async (key, value, ttl) => {
      if (key === heldKey) {
        await Effect.runPromiseWith(context)(
          Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release))),
        );
      }
      return live(key, value, ttl);
    });

  const [renamed] = yield* withSpy(holdWriteBack, () =>
    Effect.all(
      [
        callAuth("update-user", other.headers, { name: "Renamed" }),
        Deferred.await(reached).pipe(
          Effect.andThen(AuthApi.use((authApi) => authApi.revokeOtherSessions(mine.headers))),
          Effect.ensuring(Deferred.succeed(release, undefined)),
        ),
      ],
      { concurrency: "unbounded" },
    ),
  );

  expect(renamed.status).toBe(200);
  expect(yield* sessionUserIdOf(mine.headers)).toBe(user.id);
  expect(yield* sessionUserIdOf(other.headers)).toBeUndefined();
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
