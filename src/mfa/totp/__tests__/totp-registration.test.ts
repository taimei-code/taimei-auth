import { describe, expect } from "bun:test";
import { Effect, Exit, Layer } from "effect";
import {
  auditPayloadOf,
  auditRowsFor,
  drained,
  envForEachTest,
  partial,
} from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import { recordSentry } from "../../../__tests__/sentry-recorder";
import { actorOf } from "../../../__tests__/session-helpers";
import { seedUser, TestDb } from "../../../__tests__/test-db";
import { auditFailingLayer, authApiWith, mfaTotpRepoWith } from "../../../__tests__/test-layers";
import { testKvStore } from "../../../__tests__/test-ttl-store";
import { SessionRejected } from "../../../auth-service";
import { CLIENT_IP_HEADER } from "../../../client-ip";
import { EmailSender } from "../../../email/sender";
import { AuthApiError, DbError, TtlStoreError } from "../../../errors";
import { Unauthorized } from "../../../failures";
import { TtlStore } from "../../../ttl-store-service";
import {
  countMfaTotpRows,
  countRecoveryCodeRows,
  enableMfaFor,
  findMfaTotpRow,
  secretFromTotpUri,
  totpCode,
  withinOneTotpStep,
  wrongTotpCode,
} from "../../__tests__/helpers";
import { disableAttemptsKey } from "../../disable-attempt-budget";
import { AlreadyEnabled, EnrollmentChanged, InvalidCode, Locked, NotEnabled } from "../../errors";
import type { MfaCodeKind } from "../../mfa-contract";
import { activate } from "../activate-mfa";
import { mfaChallengeRequired, readOwnedMfaStatus } from "../registration";
import { disable } from "../disable-mfa";
import { enroll } from "../enroll-mfa";
import { MfaTotpRepo } from "../../../repositories";
import { consumeMatchedCode, matchOwnedCode } from "../verify-code";

const { it } = dbSuite("mfa-totp-reg-");

const CLIENT = { ip: "203.0.113.9", userAgent: "totp-reg-test" };
const headers = new Headers({ "user-agent": CLIENT.userAgent, [CLIENT_IP_HEADER]: CLIENT.ip });
const REVOKED = ["revoked=stub"];

type Stubs = {
  readonly revoke?: Effect.Effect<Headers, SessionRejected | AuthApiError>;
  readonly auditFails?: boolean;
};

const account = Effect.fnUntraced(function* (name: string, stubs: Stubs = {}) {
  const user = yield* seedUser(name);
  const actor = actorOf(user);
  const revokes: Headers[] = [];
  const mailed: string[] = [];
  const revoke =
    stubs.revoke ?? Effect.sync(() => new Headers(REVOKED.map((cookie) => ["set-cookie", cookie])));
  const layers = Layer.mergeAll(
    authApiWith(() => ({
      revokeOtherSessions: (from) =>
        Effect.sync(() => revokes.push(from)).pipe(Effect.andThen(revoke)),
    })),
    Layer.succeed(
      EmailSender,
      partial<EmailSender["Service"]>({
        sendSecurityNotice: (notice) =>
          Effect.sync(() => mailed.push(`${notice._tag}:${notice.to}`)),
      }),
    ),
    ...(stubs.auditFails ? [auditFailingLayer(new Error("audit store unavailable"))] : []),
  );
  const run = <A, E, R>(program: Effect.Effect<A, E, R>) =>
    drained(Effect.provide(program, layers));
  return {
    user,
    actor,
    revokes,
    mailed,
    run,
    status: run(readOwnedMfaStatus(actor)),
    enroll: run(enroll({ actor })),
    activate: (enrollmentId: string, code: string) =>
      run(activate({ actor, headers, enrollmentId, code })),
    disable: (code: string, kind: MfaCodeKind = "totp") =>
      run(disable({ actor, headers, code, kind })),
  };
});

const enrolledAccount = Effect.fnUntraced(function* (name: string, stubs: Stubs = {}) {
  const a = yield* account(name, stubs);
  const enrollment = yield* a.enroll;
  return { ...a, enrollment, secret: secretFromTotpUri(enrollment.totpUri) };
});

const enabledAccount = Effect.fnUntraced(function* (name: string, stubs: Stubs = {}) {
  const a = yield* account(name, stubs);
  return { ...a, ...(yield* enableMfaFor(a.user)) };
});

const useCode = (userId: string, input: { code: string; kind: MfaCodeKind }) =>
  Effect.flatMap(matchOwnedCode(userId, input), (matched) => consumeMatchedCode(userId, matched));

const disableAttemptCount = (userId: string) => testKvStore.get(disableAttemptsKey(userId));

describe("MFA の登録、有効化、無効化", () => {
  const sentry = recordSentry();
  envForEachTest({ APP_NAME: "taimei-test" });

  it.each([
    ["未登録", false, EnrollmentChanged],
    ["登録済みで未有効", true, EnrollmentChanged],
  ] as const)(
    "%sの user は MFA が無効で、チャレンジが要らず、無効化とコードの照合は NotEnabled、覚えの無い識別子の有効化は失敗し、何も残さない",
    function* ([name, enrolls, activationFailure]) {
      const a = yield* account(`not-enabled-${name}`);
      if (enrolls) yield* a.enroll;

      expect(yield* a.status).toEqual({ enabled: false, recoveryCodesRemaining: 0 });
      expect(yield* mfaChallengeRequired(a.user.id)).toBe(false);
      expect(yield* Effect.flip(a.disable("123456"))).toBeInstanceOf(NotEnabled);
      const match = matchOwnedCode(a.user.id, { code: "123456", kind: "totp" });
      expect(yield* Effect.flip(match)).toBeInstanceOf(NotEnabled);
      const activation = a.activate("no-enrollment", "123456");
      expect(yield* Effect.flip(activation)).toBeInstanceOf(activationFailure);
      expect(yield* countMfaTotpRows(a.user.id)).toBe(enrolls ? 1 : 0);
      expect(disableAttemptCount(a.user.id)).toBeNull();
      expect(yield* auditRowsFor(a.user.id, "mfa_disabled")).toEqual([]);
      expect(a.mailed).toEqual([]);
    },
  );

  it("登録の内容は otpauth の URI と重複の無いリカバリーコード 10 個で、有効化するまで何度呼んでも同じ", function* () {
    const a = yield* enrolledAccount("enroll");
    const { enrollment } = a;

    expect(enrollment.totpUri).toStartWith("otpauth://totp/");
    expect(enrollment.totpUri).toContain("taimei-test");
    expect(new Set(enrollment.recoveryCodes).size).toBe(10);
    expect(enrollment.recoveryCodes).toHaveLength(10);
    for (const code of enrollment.recoveryCodes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect((yield* findMfaTotpRow(a.user.id))?.verifiedAt).toBeNull();
    expect(yield* a.enroll).toEqual(enrollment);
  });

  it("登録の識別子が違う有効化は EnrollmentChanged、誤コードは InvalidCode で、ほかの session を切らず通知もしない", function* () {
    const a = yield* enrolledAccount("activate-wrong");

    const stale = a.activate("stale-id", yield* totpCode(a.secret));
    expect(yield* Effect.flip(stale)).toBeInstanceOf(EnrollmentChanged);
    const wrong = a.activate(a.enrollment.enrollmentId, yield* wrongTotpCode(a.secret));
    expect(yield* Effect.flip(wrong)).toBeInstanceOf(InvalidCode);
    expect((yield* findMfaTotpRow(a.user.id))?.verifiedAt).toBeNull();
    expect(a.revokes).toEqual([]);
    expect(a.mailed).toEqual([]);
  });

  it("有効化すると MFA が有効になり、ほかの session を有効にする前と後の 2 度切り、mfa_enabled を記帳して本人へ通知する", function* () {
    const a = yield* enrolledAccount("activate");

    const activated = yield* a.activate(a.enrollment.enrollmentId, yield* totpCode(a.secret));

    expect(activated.sessionChanges.getSetCookie()).toEqual(REVOKED);
    expect(a.revokes).toHaveLength(2);
    expect(a.mailed).toEqual([`MfaEnabled:${a.user.email}`]);
    expect(yield* a.status).toEqual({ enabled: true, recoveryCodesRemaining: 10 });
    expect(yield* mfaChallengeRequired(a.user.id)).toBe(true);
    const audits = yield* auditRowsFor(a.user.id, "mfa_enabled");
    expect(audits.map(auditPayloadOf)).toEqual([CLIENT]);
    expect(sentry.auditFailureEvents()).toEqual([]);
  });

  it("有効な user の登録と有効化は AlreadyEnabled で、ほかの session を切らない", function* () {
    const a = yield* enabledAccount("already-enabled");

    expect(yield* Effect.flip(a.enroll)).toBeInstanceOf(AlreadyEnabled);
    const again = a.activate(a.enrollmentId, yield* totpCode(a.secret));
    expect(yield* Effect.flip(again)).toBeInstanceOf(AlreadyEnabled);
    expect(a.revokes).toEqual([]);
    expect(a.mailed).toEqual([]);
  });

  it.each([
    ["TOTP のコード", "totp"],
    ["リカバリーコード", "recovery_code"],
  ] as const)("%sは 1 回だけ使える", function* ([, kind]) {
    const a = yield* enabledAccount(`once-${kind}`);
    const code = kind === "totp" ? yield* totpCode(a.secret) : a.recoveryCodes[0];

    yield* a.run(useCode(a.user.id, { code, kind }));

    const reused = a.run(useCode(a.user.id, { code, kind }));
    expect(yield* Effect.flip(reused)).toBeInstanceOf(InvalidCode);
    expect((yield* a.status).recoveryCodesRemaining).toBe(kind === "totp" ? 10 : 9);
  });

  it("同じリカバリーコードを同時に 2 回使うと片方だけが通り、一覧に無いコードは InvalidCode", function* () {
    const a = yield* enabledAccount("recovery-race");
    const consume = a.run(useCode(a.user.id, { code: a.recoveryCodes[0], kind: "recovery_code" }));

    const race = yield* Effect.all([Effect.exit(consume), Effect.exit(consume)], {
      concurrency: "unbounded",
    });

    expect(race.filter(Exit.isSuccess)).toHaveLength(1);
    const unknown = a.run(useCode(a.user.id, { code: "zzzzz-zzzzz", kind: "recovery_code" }));
    expect(yield* Effect.flip(unknown)).toBeInstanceOf(InvalidCode);
  });

  it("無効化は、誤コードで試行枠を 1 使い、成功すると枠を戻して行とコードを消し、ほかの session を切り、記帳して通知する", function* () {
    const a = yield* enabledAccount("disable");

    const wrong = a.disable(yield* wrongTotpCode(a.secret));
    expect(yield* Effect.flip(wrong)).toBeInstanceOf(InvalidCode);
    expect(disableAttemptCount(a.user.id)).toBe("1");
    expect(yield* countMfaTotpRows(a.user.id)).toBe(1);
    expect(a.mailed).toEqual([]);

    const disabled = yield* a.disable(a.recoveryCodes[0], "recovery_code");

    expect(disabled.sessionChanges.getSetCookie()).toEqual(REVOKED);
    expect(disableAttemptCount(a.user.id)).toBeNull();
    expect(yield* countMfaTotpRows(a.user.id)).toBe(0);
    expect(yield* countRecoveryCodeRows(a.user.id)).toBe(0);
    expect(a.mailed).toEqual([`MfaDisabled:${a.user.email}`]);
    const audits = yield* auditRowsFor(a.user.id, "mfa_disabled");
    expect(audits.map(auditPayloadOf)).toEqual([CLIENT]);
  });

  it.each([
    ["の 5 回目は通る", "4", false, []],
    ["を使い切った後は正しいコードでも Locked", "5", true, []],
    [
      "を数えられない時は正しいコードでも Locked (fail-closed)",
      "not-a-number",
      true,
      ["mfa-disable-attempt-budget"],
    ],
  ] as const)("無効化の試行枠%s", function* ([, preset, locked, reported]) {
    const a = yield* enabledAccount(`budget-${preset}`);
    testKvStore.set(disableAttemptsKey(a.user.id), preset, 60);

    const exit = yield* Effect.exit(a.disable(yield* totpCode(a.secret)));

    expect(exit).toEqual<unknown>(
      locked ? Exit.fail(new Locked()) : Exit.succeed(expect.anything()),
    );
    expect(yield* countMfaTotpRows(a.user.id)).toBe(locked ? 1 : 0);
    expect(sentry.exceptions.map(([, context]) => context?.tags?.component)).toEqual([...reported]);
  });

  it("試行枠を戻せなくても無効化は成功し、Sentry に残す", function* () {
    const a = yield* enabledAccount("budget-reset-fails");
    const ttlStore = yield* TtlStore;

    yield* a.disable(yield* totpCode(a.secret)).pipe(
      Effect.provideService(TtlStore, {
        ...ttlStore,
        delete: () => Effect.fail(new TtlStoreError({ cause: new Error("test: delete failed") })),
      }),
    );

    expect(yield* countMfaTotpRows(a.user.id)).toBe(0);
    expect(sentry.exceptions.map(([, context]) => context?.tags?.component)).toEqual([
      "mfa-disable-attempt-budget",
    ]);
  });

  it("better-auth が操作中の session を拒否した有効化は Unauthorized で、MFA は有効にならない", function* () {
    const a = yield* enrolledAccount("activate-rejected", { revoke: new SessionRejected() });

    const rejected = a.activate(a.enrollment.enrollmentId, yield* totpCode(a.secret));

    expect(yield* Effect.flip(rejected)).toBeInstanceOf(Unauthorized);
    expect(a.revokes).toHaveLength(1);
    expect((yield* findMfaTotpRow(a.user.id))?.verifiedAt).toBeNull();
    expect(yield* auditRowsFor(a.user.id, "mfa_enabled")).toEqual([]);
    expect(a.mailed).toEqual([]);
    expect([...sentry.exceptions, ...sentry.messages]).toEqual([]);
  });

  it("better-auth が操作中の session を拒否した無効化は Unauthorized で、MFA は有効のまま、送ったリカバリーコードも未使用のまま", function* () {
    const a = yield* enabledAccount("disable-rejected", { revoke: new SessionRejected() });

    const rejected = a.disable(a.recoveryCodes[0], "recovery_code");

    expect(yield* Effect.flip(rejected)).toBeInstanceOf(Unauthorized);
    expect(a.revokes).toHaveLength(1);
    expect(yield* a.status).toEqual({ enabled: true, recoveryCodesRemaining: 10 });
    expect(yield* auditRowsFor(a.user.id, "mfa_disabled")).toEqual([]);
    expect(a.mailed).toEqual([]);
    expect([...sentry.exceptions, ...sentry.messages]).toEqual([]);
  });

  it("ほかの session を切る呼び出しの AuthApiError は、Unauthorized にせずそのまま返す", function* () {
    const down = new AuthApiError({ cause: new Error("session store unavailable") });
    const a = yield* enrolledAccount("activate-revoke-down", { revoke: Effect.fail(down) });

    const failed = a.activate(a.enrollment.enrollmentId, yield* totpCode(a.secret));

    expect(yield* Effect.flip(failed)).toBe(down);
  });

  it("有効にした後の 2 度目の失効だけが失敗しても、有効化は成功し、記帳と通知を行い、Sentry に warning を残す", function* () {
    let calls = 0;
    const down = new AuthApiError({ cause: new Error("session store unavailable") });
    const revoke = Effect.suspend(() =>
      ++calls === 1 ? Effect.succeed(new Headers()) : Effect.fail(down),
    );
    const a = yield* enrolledAccount("second-revoke-down", { revoke });

    yield* a.activate(a.enrollment.enrollmentId, yield* totpCode(a.secret));

    expect(yield* a.status).toMatchObject({ enabled: true });
    expect(yield* auditRowsFor(a.user.id, "mfa_enabled")).toHaveLength(1);
    expect(a.mailed).toEqual([`MfaEnabled:${a.user.email}`]);
    expect(sentry.warnings().map(([error, context]) => [error, context?.tags])).toEqual([
      [down.cause, { component: "mfa-activation-second-revoke" }],
    ]);
  });

  it("audit の書き込みに失敗しても有効化と無効化は成功し、Sentry に event を残す", function* () {
    const a = yield* enrolledAccount("audit-fail", { auditFails: true });

    yield* withinOneTotpStep(
      totpCode(a.secret, -1).pipe(
        Effect.flatMap((code) => a.activate(a.enrollment.enrollmentId, code)),
      ),
    );
    expect((yield* findMfaTotpRow(a.user.id))?.verifiedAt).not.toBeNull();
    yield* a.disable(yield* totpCode(a.secret));

    expect(yield* countMfaTotpRows(a.user.id)).toBe(0);
    expect(sentry.auditFailureEvents()).toEqual(["mfa_enabled", "mfa_disabled"]);
  });

  it("使い終えたコードでの無効化は InvalidCode で、ほかの session を切らず、MFA は有効のまま残る", function* () {
    const a = yield* enabledAccount("disable-spent");
    const code = yield* totpCode(a.secret);
    yield* a.run(useCode(a.user.id, { code, kind: "totp" }));

    expect(yield* Effect.flip(a.disable(code))).toBeInstanceOf(InvalidCode);

    expect(a.revokes).toEqual([]);
    expect(yield* a.status).toMatchObject({ enabled: true });
  });

  it("コードの照合の後に別の経路が登録を消すと、無効化は InvalidCode で止まり、mfa_disabled も通知も出さない", function* () {
    const mfa = yield* MfaTotpRepo;
    const userId = (yield* TestDb).ids.userId("disable-raced");
    const revoke = mfa.deleteMfaTotp(userId).pipe(Effect.as(new Headers()), Effect.orDie);
    const a = yield* enabledAccount("disable-raced", { revoke });

    const raced = a.disable(yield* totpCode(a.secret));

    expect(yield* Effect.flip(raced)).toBeInstanceOf(InvalidCode);
    expect(yield* auditRowsFor(userId, "mfa_disabled")).toEqual([]);
    expect(a.mailed).toEqual([]);
  });

  it("リカバリーコードを保存した後で失敗すると、登録の行もコードも残らない", function* () {
    const a = yield* account("enroll-rollback");
    const down = new DbError({ cause: "recovery code store down" });
    const failingAfterSaving = mfaTotpRepoWith((live) => ({
      insertRecoveryCodes: (...args) =>
        live.insertRecoveryCodes(...args).pipe(Effect.andThen(Effect.fail(down))),
    }));

    const failed = a.run(enroll({ actor: a.actor }).pipe(Effect.provide(failingAfterSaving)));

    expect(yield* Effect.flip(failed)).toBe(down);
    expect(yield* countMfaTotpRows(a.user.id)).toBe(0);
    expect(yield* countRecoveryCodeRows(a.user.id)).toBe(0);
  });

  it("登録を同時に 2 回呼ぶと、両方の応答が先に書いた方の内容になり、行は 1 つ", function* () {
    const a = yield* account("enroll-race");

    const [first, second] = yield* Effect.all([a.enroll, a.enroll], { concurrency: "unbounded" });

    expect(first).toEqual(second);
    expect(yield* countMfaTotpRows(a.user.id)).toBe(1);
    expect(yield* countRecoveryCodeRows(a.user.id)).toBe(10);
  });

  it("登録の競合に負けた後で行が消えていると EnrollmentChanged で、行もリカバリーコードも残らない", function* () {
    const a = yield* account("enroll-lost");
    const lostInsertRace = Layer.effect(
      MfaTotpRepo,
      Effect.map(MfaTotpRepo, (repo) =>
        MfaTotpRepo.of({ ...repo, insertMfaTotpEnrollment: () => Effect.succeed(false) }),
      ),
    );

    const lost = a.run(enroll({ actor: a.actor }).pipe(Effect.provide(lostInsertRace)));

    expect(yield* Effect.flip(lost)).toBeInstanceOf(EnrollmentChanged);
    expect(yield* countMfaTotpRows(a.user.id)).toBe(0);
    expect(yield* countRecoveryCodeRows(a.user.id)).toBe(0);
  });
});
