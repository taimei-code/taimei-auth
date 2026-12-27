import { expect } from "bun:test";
import { Effect } from "effect";
import { envForEachTest } from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import { recordSentry } from "../../../__tests__/sentry-recorder";
import { issueTestChallenge, seedMfaUser, totpCode, wrongTotpCode } from "../../__tests__/helpers";
import { Locked } from "../../errors";
import { completeLoginChallenge } from "../complete-login-challenge";

const { it } = dbSuite("login-guess-limit-");
recordSentry();
envForEachTest({ APP_NAME: "taimei-test" });

const WRONG_CODES_PER_LOGIN = 4;
const LOGINS = 25;

it("ログインし直すたびに新しいチャレンジを受け取っても、24 時間に 50 回を超えて間違えたアカウントには、正しいコードも照合しない", function* () {
  const enabled = yield* seedMfaUser("guessing");
  const newChallenge = () =>
    issueTestChallenge({ userId: enabled.user.id, redirectUrl: "/account", method: "magic_link" });
  const wrong = yield* wrongTotpCode(enabled.secret);

  for (let login = 0; login < LOGINS; login += 1) {
    const { headers } = yield* newChallenge();
    for (let guess = 0; guess < WRONG_CODES_PER_LOGIN; guess += 1)
      yield* Effect.flip(completeLoginChallenge(headers, { code: wrong, kind: "totp" }));
  }

  const { headers } = yield* newChallenge();
  const right = { code: yield* totpCode(enabled.secret), kind: "totp" as const };
  expect(yield* Effect.flip(completeLoginChallenge(headers, right))).toBeInstanceOf(Locked);
});
