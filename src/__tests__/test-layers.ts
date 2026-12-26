import { Clock, type Context, Deferred, Effect, Layer, Ref, Schedule } from "effect";
import {
  AuditLog,
  CompanyRepo,
  HealthRepo,
  InvitationRepo,
  MembershipRepo,
  MfaTotpRepo,
  PasskeyRepo,
  RepositoriesLive,
  UserRepo,
} from "../repositories";
import { AuthApi } from "../auth-service";
import { authApiLive } from "../auth-wiring";
import { AuthApiError, DbError, TtlStoreError } from "../errors";
import type { RateWindowResult } from "../ttl-store";
import { TtlStore } from "../ttl-store-service";
import { partial } from "./live-runner";
import { TestDb, testDbLockWaits } from "./test-db";

export const failingTtlStoreLayer: Layer.Layer<TtlStore> = Layer.succeed(
  TtlStore,
  partial<TtlStore["Service"]>({
    incrementRateWindow: () =>
      Effect.fail(new TtlStoreError({ cause: new Error("test: ttl store down") })),
  }),
);

export const ttlStoreReturning = (result: RateWindowResult): Layer.Layer<TtlStore> =>
  Layer.succeed(
    TtlStore,
    partial<TtlStore["Service"]>({ incrementRateWindow: () => Effect.succeed(result) }),
  );

export const healthRepoLayer = (
  pingDatabase: HealthRepo["Service"]["pingDatabase"],
): Layer.Layer<HealthRepo> => Layer.succeed(HealthRepo, { pingDatabase });

export const ttlStorePingLayer = (ping: TtlStore["Service"]["ping"]): Layer.Layer<TtlStore> =>
  Layer.succeed(TtlStore, partial<TtlStore["Service"]>({ ping }));

export const authApiWith = (
  override: (live: AuthApi["Service"]) => Partial<AuthApi["Service"]>,
): Layer.Layer<AuthApi> => Layer.succeed(AuthApi, { ...authApiLive, ...override(authApiLive) });

export const auditFailingLayer = (cause: unknown): Layer.Layer<AuditLog> =>
  Layer.succeed(
    AuditLog,
    partial<AuditLog["Service"]>({
      appendAuditLog: () => Effect.fail(new DbError({ cause })),
    }),
  );

const overriding =
  <Self, Service extends object>(repository: Context.Key<Self, Service>) =>
  (override: (live: Service) => Partial<Service>) =>
    Layer.effect(
      repository,
      Effect.map(repository, (live) => ({ ...live, ...override(live) })),
    ).pipe(Layer.provide(RepositoriesLive));

export const auditLogWith = overriding(AuditLog);
export const companyRepoWith = overriding(CompanyRepo);
export const invitationRepoWith = overriding(InvitationRepo);
export const membershipRepoWith = overriding(MembershipRepo);
export const mfaTotpRepoWith = overriding(MfaTotpRepo);
export const passkeyRepoWith = overriding(PasskeyRepo);
export const userRepoWith = overriding(UserRepo);

export const withClock =
  (override: (live: Clock.Clock) => Partial<Clock.Clock>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Clock.clockWith((live) =>
      Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: () => live.currentTimeMillisUnsafe(),
        currentTimeMillis: live.currentTimeMillis,
        currentTimeNanosUnsafe: () => live.currentTimeNanosUnsafe(),
        currentTimeNanos: live.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: live.monotonicTimeNanos,
        sleep: (duration) => live.sleep(duration),
        ...override(live),
      }),
    );

export type Step = <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

export const holdUntilReleased =
  (reached: Deferred.Deferred<void>, release: Deferred.Deferred<void>): Step =>
  (step) =>
    step.pipe(
      Effect.tap(() => Deferred.succeed(reached, undefined)),
      Effect.tap(() => Deferred.await(release)),
    );

const LOCK_WAIT_DEADLINE = "3 seconds";

export const untilBlocked = (waiters = 1) =>
  testDbLockWaits.countBackendsWaitingOnLock().pipe(
    Effect.orDie,
    Effect.repeat({ until: (count) => count >= waiters, schedule: Schedule.spaced("1 millis") }),
    Effect.timeoutOrElse({
      duration: LOCK_WAIT_DEADLINE,
      orElse: () => Effect.die(new Error(`lock を待つ接続が ${waiters} 本にならない`)),
    }),
    Effect.asVoid,
  );

export const releaseOnceBlocked = (release: Deferred.Deferred<void>, waiters = 1) =>
  untilBlocked(waiters).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));

export const reachedOrBlocked = (event: Deferred.Deferred<void>, waiters = 1) =>
  Effect.raceFirst(Deferred.await(event), untilBlocked(waiters));

export const twoMeetOrBlock = Effect.fnUntraced(function* () {
  const arrivals = yield* Ref.make(0);
  const allArrived = yield* Deferred.make<void>();
  const meet: Step = (step) =>
    Ref.updateAndGet(arrivals, (count) => count + 1).pipe(
      Effect.flatMap((count) =>
        count === 2 ? Deferred.succeed(allArrived, undefined) : Effect.void,
      ),
      Effect.andThen(reachedOrBlocked(allArrived)),
      Effect.andThen(step),
    );
  return meet;
});

const signalAndWait = (reached: Deferred.Deferred<void>, until: Deferred.Deferred<void>) =>
  Deferred.succeed(reached, undefined).pipe(Effect.andThen(reachedOrBlocked(until)));

export const signalThenWait =
  (reached: Deferred.Deferred<void>, until: Deferred.Deferred<void>): Step =>
  (step) =>
    step.pipe(Effect.tap(() => signalAndWait(reached, until)));

export const waitBefore =
  (reached: Deferred.Deferred<void>, until: Deferred.Deferred<void>): Step =>
  (step) =>
    signalAndWait(reached, until).pipe(Effect.andThen(step));

export const failingSessionDeletion = Effect.gen(function* () {
  const db = yield* TestDb;
  const userRowPresentAtCall = yield* Ref.make<boolean[]>([]);
  const layer = authApiWith(() => ({
    deleteUserSessions: (userId) =>
      db.readUser(userId).pipe(
        Effect.tap((row) =>
          Ref.update(userRowPresentAtCall, (seen) => [...seen, row !== undefined]),
        ),
        Effect.orDie,
        Effect.andThen(new AuthApiError({ cause: "ttl store down" })),
      ),
  }));
  return { layer, userRowPresentAtCall };
});
