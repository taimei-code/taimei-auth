import { afterAll, describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { auditRowsFor, dbTest, observing } from "../../src/__tests__/live-runner";
import { TestDb } from "../../src/__tests__/test-db";
import {
  countRecoveryCodeRows,
  enableMfaFor,
  findMfaTotpRow,
} from "../../src/mfa/__tests__/helpers";
import { actorOf } from "../../src/__tests__/session-helpers";
import { enroll } from "../../src/mfa/totp";
import { forceDisableMfa } from "../../src/mfa/totp/disable-mfa";
import { MfaTotpRepo } from "../../src/mfa/totp/ports";
import { toDisableUserMfaReport } from "../disable-user-mfa";

describe("toDisableUserMfaReport", () => {
  test("changed success is stdout with notified", () => {
    expect(toDisableUserMfaReport("user-1", { _tag: "Disabled", notified: true })).toEqual({
      stream: "stdout",
      exitCode: 0,
      body: { userId: "user-1", changed: true, notified: true },
    });
  });

  test("idempotent success keeps the existing reason key", () => {
    expect(toDisableUserMfaReport("user-1", { _tag: "NotRegistered" })).toEqual({
      stream: "stdout",
      exitCode: 0,
      body: { userId: "user-1", changed: false, reason: "mfa_not_enabled" },
    });
  });

  test("not_found is stderr with the canonical error", () => {
    expect(toDisableUserMfaReport("user-1", { _tag: "UserNotFound" })).toEqual({
      stream: "stderr",
      exitCode: 1,
      body: { userId: "user-1", error: "not_found" },
    });
  });
});

const { run, cleanup } = dbTest("mgmt-mfa-");
const DISABLED_EMAIL_LOG = "[TEST] mfa disabled email for";

describe("forceDisableMfa (統合)", () => {
  afterAll(cleanup);

  test("有効な user: 行と回復コードを消し、mfa_disabled を記帳し、通知を待って notified: true", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("enabled");
        yield* observing(enableMfaFor(user));

        const { value: first, logs } = yield* observing(forceDisableMfa(user.id));
        expect(first).toEqual({ _tag: "Disabled", notified: true });
        expect(yield* findMfaTotpRow(user.id)).toBeUndefined();
        expect(yield* countRecoveryCodeRows(user.id)).toBe(0);
        const rows = yield* auditRowsFor(user.id, "mfa_disabled");
        expect(rows.length).toBe(1);
        expect(rows[0]?.payload).toEqual({ ip: null, userAgent: "management/disable-user-mfa" });
        expect(logs.some((line) => line.includes(`${DISABLED_EMAIL_LOG} ${user.email}`))).toBe(
          true,
        );

        const { value: second, logs: secondLogs } = yield* observing(forceDisableMfa(user.id));
        expect(second).toEqual({ _tag: "NotRegistered" });
        expect((yield* auditRowsFor(user.id, "mfa_disabled")).length).toBe(1);
        expect(secondLogs.some((line) => line.includes(DISABLED_EMAIL_LOG))).toBe(false);
      }),
    ));

  test("登録済み未有効 (verifiedAt NULL) の user: 行は消すが changed: false、記帳も通知もしない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const user = yield* db.seedUser("pending");
        yield* enroll({ actor: actorOf(user) });

        const { value, logs } = yield* observing(forceDisableMfa(user.id));
        expect(value).toEqual({ _tag: "UnverifiedCleared" });
        expect(yield* findMfaTotpRow(user.id)).toBeUndefined();
        expect(yield* countRecoveryCodeRows(user.id)).toBe(0);
        expect((yield* auditRowsFor(user.id, "mfa_disabled")).length).toBe(0);
        expect(logs.some((line) => line.includes(DISABLED_EMAIL_LOG))).toBe(false);
      }),
    ));

  test("存在しない user は not_found", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        expect(yield* forceDisableMfa(db.ids.userId("missing"))).toEqual({ _tag: "UserNotFound" });
      }),
    ));
});

describe("運用救済の原因の区別 (統合)", () => {
  afterAll(cleanup);

  const rowDeletedByAnotherPath = Layer.effect(
    MfaTotpRepo,
    Effect.map(MfaTotpRepo, (repo) =>
      MfaTotpRepo.of({ ...repo, deleteMfaTotp: () => Effect.succeed(0) }),
    ),
  );

  const reportFor = (userId: string) =>
    Effect.map(forceDisableMfa(userId), (result) => toDisableUserMfaReport(userId, result));

  test("未登録、登録済み未有効、有効だが消す前に別の経路が消した user は、結果で互いに区別できる", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const unregistered = yield* db.seedUser("cause-unregistered");
        const pending = yield* db.seedUser("cause-pending");
        const raced = yield* db.seedUser("cause-raced");
        yield* enroll({ actor: actorOf(pending) });
        yield* observing(enableMfaFor(raced));

        const results = [
          yield* forceDisableMfa(unregistered.id),
          yield* forceDisableMfa(pending.id),
          yield* forceDisableMfa(raced.id).pipe(Effect.provide(rowDeletedByAnotherPath)),
        ];

        expect(results[0]).not.toEqual(results[1]);
        expect(results[0]).not.toEqual(results[2]);
        expect(results[1]).not.toEqual(results[2]);
      }),
    ));

  test("CLI の出力は、3 つの原因のどれでも changed: false と reason mfa_not_enabled で終了コード 0、有効な user は changed: true と notified、存在しない user は not_found で終了コード 1", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const unregistered = yield* db.seedUser("cli-unregistered");
        const pending = yield* db.seedUser("cli-pending");
        const raced = yield* db.seedUser("cli-raced");
        const enabled = yield* db.seedUser("cli-enabled");
        yield* enroll({ actor: actorOf(pending) });
        yield* observing(enableMfaFor(raced));
        yield* observing(enableMfaFor(enabled));
        const unchanged = (userId: string) => ({
          stream: "stdout" as const,
          exitCode: 0 as const,
          body: { userId, changed: false, reason: "mfa_not_enabled" },
        });

        expect(yield* reportFor(unregistered.id)).toEqual(unchanged(unregistered.id));
        expect(yield* reportFor(pending.id)).toEqual(unchanged(pending.id));
        expect(yield* findMfaTotpRow(pending.id)).toBeUndefined();
        expect(yield* countRecoveryCodeRows(pending.id)).toBe(0);
        expect(yield* reportFor(raced.id).pipe(Effect.provide(rowDeletedByAnotherPath))).toEqual(
          unchanged(raced.id),
        );
        expect((yield* observing(reportFor(enabled.id))).value).toEqual({
          stream: "stdout",
          exitCode: 0,
          body: { userId: enabled.id, changed: true, notified: true },
        });
        const missing = db.ids.userId("cli-missing");
        expect(yield* reportFor(missing)).toEqual({
          stream: "stderr",
          exitCode: 1,
          body: { userId: missing, error: "not_found" },
        });
      }),
    ));

  test("行が無く回復コードだけが残った user は、回復コードを消し、CLI は changed: false を出す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const orphan = yield* db.seedUser("cli-orphan");
        yield* enroll({ actor: actorOf(orphan) });
        yield* MfaTotpRepo.use((repo) => repo.deleteMfaTotp(orphan.id));
        expect(yield* findMfaTotpRow(orphan.id)).toBeUndefined();
        expect(yield* countRecoveryCodeRows(orphan.id)).toBeGreaterThan(0);

        expect(yield* reportFor(orphan.id)).toEqual({
          stream: "stdout",
          exitCode: 0,
          body: { userId: orphan.id, changed: false, reason: "mfa_not_enabled" },
        });
        expect(yield* countRecoveryCodeRows(orphan.id)).toBe(0);
      }),
    ));
});
