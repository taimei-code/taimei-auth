import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { auditPayloadOf, auditRowsFor, observing } from "../../src/__tests__/live-runner";
import { dbSuite } from "../../src/__tests__/scenario";
import { actorOf } from "../../src/__tests__/session-helpers";
import { seedUser, TestDb } from "../../src/__tests__/test-db";
import {
  countRecoveryCodeRows,
  enableMfaFor,
  findMfaTotpRow,
} from "../../src/mfa/__tests__/helpers";
import { enroll } from "../../src/mfa/totp/enroll-mfa";
import { forceDisableMfa } from "../../src/mfa/totp/disable-mfa";
import { MfaTotpRepo } from "../../src/repositories";
import { toDisableUserMfaReport } from "../disable-user-mfa";

const { it } = dbSuite("mgmt-mfa-");

const DISABLED_EMAIL_LOG = "[TEST] mfa disabled email for";

const rowDeletedByAnotherPath = Layer.effect(
  MfaTotpRepo,
  Effect.map(MfaTotpRepo, (repo) =>
    MfaTotpRepo.of({ ...repo, deleteMfaTotp: () => Effect.succeed(0) }),
  ),
);

const forceDisabled = Effect.fnUntraced(function* (userId: string) {
  const { value, logs } = yield* observing(forceDisableMfa(userId));
  return {
    result: value,
    report: toDisableUserMfaReport(userId, value),
    mailed: logs.filter((line) => line.includes(DISABLED_EMAIL_LOG)),
    audits: (yield* auditRowsFor(userId, "mfa_disabled")).map(auditPayloadOf),
  };
});

const unchanged = (userId: string) => ({
  stream: "stdout" as const,
  exitCode: 0 as const,
  body: { userId, changed: false, reason: "mfa_not_enabled" },
});

const enrollOnly = Effect.fnUntraced(function* (name: string) {
  const user = yield* seedUser(name);
  yield* enroll({ actor: actorOf(user) });
  return user;
});

const rowLeftNowhere = Effect.fnUntraced(function* (name: string) {
  const user = yield* enrollOnly(name);
  yield* MfaTotpRepo.use((repo) => repo.deleteMfaTotp(user.id));
  expect(yield* countRecoveryCodeRows(user.id)).toBeGreaterThan(0);
  return user;
});

type Prepare = (name: string) => ReturnType<typeof enrollOnly>;

const NOT_ENABLED: ReadonlyArray<
  readonly [string, "NotRegistered" | "UnverifiedCleared", string, Prepare]
> = [
  ["未登録", "NotRegistered", "unregistered", seedUser],
  ["登録済み未有効", "UnverifiedCleared", "pending", enrollOnly],
  ["行が無くリカバリーコードだけが残った", "NotRegistered", "orphan", rowLeftNowhere],
];

describe("運用の MFA の無効化 (disable-user-mfa)", () => {
  it("有効な user は行とリカバリーコードを消し、mfa_disabled を記帳し、通知を待って changed: true を出力する", function* () {
    const user = yield* seedUser("enabled");
    yield* observing(enableMfaFor(user));

    const disabled = yield* forceDisabled(user.id);

    expect(disabled.result).toEqual({ _tag: "Disabled", notified: true });
    expect(disabled.report).toEqual({
      stream: "stdout",
      exitCode: 0,
      body: { userId: user.id, changed: true, notified: true },
    });
    expect(disabled.audits).toEqual([{ ip: null, userAgent: "management/disable-user-mfa" }]);
    expect(disabled.mailed).toEqual<unknown>([expect.stringContaining(user.email)]);
    expect(yield* findMfaTotpRow(user.id)).toBeUndefined();
    expect(yield* countRecoveryCodeRows(user.id)).toBe(0);
  });

  it.each(
    NOT_ENABLED,
  )("%sの user は changed: false を出力し、残った登録を消して、記帳も通知もしない", function* ([
    ,
    tag,
    name,
    prepare,
  ]) {
    const user = yield* prepare(name);

    const disabled = yield* forceDisabled(user.id);

    expect(disabled.result).toEqual({ _tag: tag });
    expect(disabled.report).toEqual(unchanged(user.id));
    expect([...disabled.audits, ...disabled.mailed]).toEqual([]);
    expect(yield* findMfaTotpRow(user.id)).toBeUndefined();
    expect(yield* countRecoveryCodeRows(user.id)).toBe(0);
  });

  it("消す前に別の経路が登録を消した user は、changed: false を出力し、記帳も通知もしない", function* () {
    const user = yield* seedUser("raced");
    yield* observing(enableMfaFor(user));

    const disabled = yield* forceDisabled(user.id).pipe(Effect.provide(rowDeletedByAnotherPath));

    expect(disabled.result).toEqual({ _tag: "AlreadyDisabled" });
    expect(disabled.report).toEqual(unchanged(user.id));
    expect([...disabled.audits, ...disabled.mailed]).toEqual([]);
  });

  it("存在しない user は not_found を stderr に出力して終了コード 1", function* () {
    const missing = (yield* TestDb).ids.userId("missing");

    const disabled = yield* forceDisabled(missing);

    expect(disabled.report).toEqual({
      stream: "stderr",
      exitCode: 1,
      body: { userId: missing, error: "not_found" },
    });
  });
});
