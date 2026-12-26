import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { drained, envForEachTest } from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import { mfaTotpRepoWith, waitBefore } from "../../../__tests__/test-layers";
import {
  cleanupIssuedChallenges,
  enableMfaFor,
  findMfaTotpRow,
  issueTestChallenge,
  seedMfaUser,
  totpCode,
} from "../../__tests__/helpers";
import { completeLoginChallenge } from "../complete-login-challenge";
import { disable, forceDisableMfa } from "../disable-mfa";

const { it } = dbSuite("mfa-reenroll-race-");

envForEachTest({ APP_NAME: "taimei-test" });

const reenrolledBeforeConsuming = Effect.fnUntraced(function* <A, E, R>(
  enabled: { readonly user: { readonly id: string; readonly email: string } },
  consuming: Effect.Effect<A, E, R>,
) {
  const matched = yield* Deferred.make<void>();
  const reenrolled = yield* Deferred.make<void>();
  const holdBeforeConsuming = mfaTotpRepoWith((live) => ({
    consumeTotpTimestep: (...args) =>
      live.consumeTotpTimestep(...args).pipe(waitBefore(matched, reenrolled)),
  }));
  const reenrolling = Deferred.await(matched).pipe(
    Effect.andThen(drained(forceDisableMfa(enabled.user.id))),
    Effect.andThen(drained(enableMfaFor(enabled.user))),
    Effect.ensuring(Deferred.succeed(reenrolled, undefined)),
  );
  const [consumed, renewed] = yield* Effect.all(
    [consuming.pipe(Effect.provide(holdBeforeConsuming), Effect.exit), reenrolling],
    { concurrency: "unbounded" },
  );
  const row = yield* findMfaTotpRow(enabled.user.id);
  expect([row?.enrollmentId, row?.verifiedAt === null]).toEqual([renewed.enrollmentId, false]);
  return yield* Effect.flip(consumed);
});

it("コードを照合してから消費するまでに登録し直すと、前の登録のコードでのログインは InvalidCode になる", function* () {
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

  expect((yield* reenrolledBeforeConsuming(enabled, login))._tag).toBe("InvalidCode");
  yield* cleanupIssuedChallenges();
});

it("コードを照合してから消費するまでに登録し直すと、前の登録のコードでの無効化は InvalidCode で、新しい登録は残る", function* () {
  const enabled = yield* seedMfaUser("disable");
  const disabling = drained(
    disable({
      actor: enabled.actor,
      headers: enabled.session.headers,
      code: yield* totpCode(enabled.secret),
      kind: "totp",
    }),
  );

  expect((yield* reenrolledBeforeConsuming(enabled, disabling))._tag).toBe("InvalidCode");
});
