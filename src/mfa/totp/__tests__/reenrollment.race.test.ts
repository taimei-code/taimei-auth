import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { drained, envForEachTest } from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import { mfaTotpRepoWith } from "../../../__tests__/test-layers";
import {
  cleanupIssuedChallenges,
  countRecoveryCodeRows,
  enableMfaFor,
  findMfaTotpRow,
  issueTestChallenge,
  seedMfaUser,
  totpCode,
} from "../../__tests__/helpers";
import { ChallengeExpired } from "../../errors";
import { completeLoginChallenge } from "../complete-login-challenge";
import { disable, forceDisableMfa } from "../disable-mfa";

const { it } = dbSuite("mfa-reenroll-race-");

envForEachTest({ APP_NAME: "taimei-test" });

type Hold = <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

const whileReenrolling = Effect.fnUntraced(function* <A, E, R>(
  enabled: { readonly user: { readonly id: string; readonly email: string } },
  consuming: Effect.Effect<A, E, R>,
  heldBy: (hold: Hold) => ReturnType<typeof mfaTotpRepoWith>,
) {
  const reached = yield* Deferred.make<void>();
  const reenrolled = yield* Deferred.make<void>();
  const hold: Hold = (step) =>
    Deferred.succeed(reached, undefined).pipe(
      Effect.andThen(Deferred.await(reenrolled)),
      Effect.andThen(step),
    );
  const reenrolling = Deferred.await(reached).pipe(
    Effect.andThen(drained(forceDisableMfa(enabled.user.id))),
    Effect.andThen(drained(enableMfaFor(enabled.user))),
    Effect.ensuring(Deferred.succeed(reenrolled, undefined)),
  );
  const [consumed, renewed] = yield* Effect.all(
    [
      consuming.pipe(
        Effect.provide(heldBy(hold)),
        Effect.ensuring(Deferred.succeed(reached, undefined)),
        Effect.exit,
      ),
      reenrolling,
    ],
    { concurrency: "unbounded" },
  );
  const row = yield* findMfaTotpRow(enabled.user.id);
  expect([row?.enrollmentId, row?.verifiedAt === null]).toEqual([renewed.enrollmentId, false]);
  expect(yield* countRecoveryCodeRows(enabled.user.id)).toBe(10);
  return yield* Effect.flip(consumed);
});

const beforeConsuming = (hold: Hold) =>
  mfaTotpRepoWith((live) => ({
    consumeTotpTimestep: (...args) => live.consumeTotpTimestep(...args).pipe(hold),
  }));

const beforeDeleting = (hold: Hold) =>
  mfaTotpRepoWith((live) => ({
    deleteMfaTotpEnrollment: (...args) => live.deleteMfaTotpEnrollment(...args).pipe(hold),
  }));

it("コードを照合してから消費するまでに登録し直すと、前の登録のコードでのログインは、チャレンジを使い切っているので ChallengeExpired になる", function* () {
  const enabled = yield* seedMfaUser("login");
  const challenge = yield* issueTestChallenge({
    userId: enabled.user.id,
    redirectUrl: "/account",
    method: "magic_link",
  });
  const login = completeLoginChallenge(challenge.headers, {
    code: yield* totpCode(enabled.secret),
    kind: "totp",
  });

  expect(yield* whileReenrolling(enabled, login, beforeConsuming)).toBeInstanceOf(ChallengeExpired);
  yield* cleanupIssuedChallenges();
});

it.each([
  ["照合してから消費する", "consume", beforeConsuming],
  ["消費してから登録を消す", "delete", beforeDeleting],
] as const)(
  "コードを%sまでに登録し直すと、前の登録のコードでの無効化は InvalidCode で、新しい登録は残る",
  function* ([, name, heldBy]) {
    const enabled = yield* seedMfaUser(`disable-${name}`);
    const disabling = drained(
      disable({
        actor: enabled.actor,
        headers: enabled.session.headers,
        code: yield* totpCode(enabled.secret),
        kind: "totp",
      }),
    );

    expect((yield* whileReenrolling(enabled, disabling, heldBy))._tag).toBe("InvalidCode");
  },
);
