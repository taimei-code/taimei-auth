import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { drained, envForEachTest } from "../../../__tests__/live-runner";
import { dbSuite } from "../../../__tests__/scenario";
import {
  actorOf,
  browserCookieHeaders,
  createSessionFor,
  followMagicLink,
  requestMagicLink,
  sessionUserIdOf,
} from "../../../__tests__/session-helpers";
import { seedUser } from "../../../__tests__/test-db";
import { mfaTotpRepoWith, waitBefore } from "../../../__tests__/test-layers";
import { secretFromTotpUri, totpCode } from "../../__tests__/helpers";
import { activate } from "../activate-mfa";
import { enroll } from "../enroll-mfa";
import { mfaChallengeRequired } from "../registration";

const { it } = dbSuite("mfa-activation-race-");

envForEachTest({ APP_NAME: "taimei-test" });

it("有効化の途中で第二要素を通らずにログインした session は、有効化の後に残らない", function* () {
  const user = yield* seedUser("login");
  const actor = actorOf(user);
  const mine = yield* createSessionFor(user.id);
  const { totpUri, enrollmentId } = yield* enroll({ actor });
  const code = yield* totpCode(secretFromTotpUri(totpUri));
  const link = yield* requestMagicLink({
    email: user.email,
    callbackURL: "http://localhost:3100/account",
  });
  const enabling = yield* Deferred.make<void>();
  const loggedIn = yield* Deferred.make<void>();
  const holdBeforeEnabling = mfaTotpRepoWith((live) => ({
    activateMfaTotp: (...args) =>
      live.activateMfaTotp(...args).pipe(waitBefore(enabling, loggedIn)),
  }));

  const [, login] = yield* Effect.all(
    [
      drained(activate({ actor, headers: mine.headers, enrollmentId, code })).pipe(
        Effect.provide(holdBeforeEnabling),
      ),
      Deferred.await(enabling).pipe(
        Effect.andThen(followMagicLink(link)),
        Effect.tap(() => Deferred.succeed(loggedIn, undefined)),
      ),
    ],
    { concurrency: "unbounded" },
  );

  expect(yield* mfaChallengeRequired(user.id)).toBe(true);
  expect(yield* sessionUserIdOf(mine.headers)).toBe(user.id);
  expect(yield* sessionUserIdOf(browserCookieHeaders(login.response))).toBeUndefined();
});
