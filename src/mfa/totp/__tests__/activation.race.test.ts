import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { drained, envForEachTest } from "../../../__tests__/live-runner";
import { AuthApi } from "../../../auth-service";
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
import { AlreadyEnabled, EnrollmentChanged } from "../../errors";
import { activate } from "../activate-mfa";
import { forceDisableMfa } from "../disable-mfa";
import { enroll } from "../enroll-mfa";
import { mfaChallengeRequired } from "../registration";

const { it } = dbSuite("mfa-activation-race-");

envForEachTest({ APP_NAME: "taimei-test" });

const activationDuringLogin = Effect.fnUntraced(function* <A, E, R>(
  name: string,
  afterLogin: (login: Headers) => Effect.Effect<A, E, R>,
) {
  const user = yield* seedUser(name);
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
  const loggingIn = Effect.gen(function* () {
    yield* Deferred.await(enabling);
    const { response } = yield* followMagicLink(link);
    const headers = browserCookieHeaders(response);
    expect(yield* sessionUserIdOf(headers)).toBe(user.id);
    yield* afterLogin(headers);
    return headers;
  }).pipe(Effect.ensuring(Deferred.succeed(loggedIn, undefined)));

  const [, login] = yield* Effect.all(
    [
      drained(activate({ actor, headers: mine.headers, enrollmentId, code })).pipe(
        Effect.provide(holdBeforeEnabling),
      ),
      loggingIn,
    ],
    { concurrency: "unbounded" },
  );
  expect(yield* mfaChallengeRequired(user.id)).toBe(true);
  return { user, mine: mine.headers, login };
});

it("有効化の途中で第二要素を通らずにログインした session は、有効化の後に残らない", function* () {
  const s = yield* activationDuringLogin("login", () => Effect.void);

  expect(yield* sessionUserIdOf(s.mine)).toBe(s.user.id);
  expect(yield* sessionUserIdOf(s.login)).toBeUndefined();
});

it("有効化の途中でログインした session が、操作中の session を切っても、第二要素を通らない session は残らない", function* () {
  const s = yield* activationDuringLogin("counter-revoke", (login) =>
    AuthApi.use((authApi) => authApi.revokeOtherSessions(login)),
  );

  expect(yield* sessionUserIdOf(s.mine)).toBeUndefined();
  expect(yield* sessionUserIdOf(s.login)).toBeUndefined();
});

const enrolledCode = Effect.fnUntraced(function* (actor: ReturnType<typeof actorOf>) {
  const { totpUri, enrollmentId } = yield* enroll({ actor });
  return { enrollmentId, code: yield* totpCode(secretFromTotpUri(totpUri)) };
});

type Enrolled = Effect.Success<ReturnType<typeof enrolledCode>>;

it.each([
  [
    "登録が消える",
    "gone",
    EnrollmentChanged,
    ({ id }: ReturnType<typeof actorOf>) => drained(forceDisableMfa(id)),
  ],
  [
    "登録し直される",
    "replaced",
    EnrollmentChanged,
    (actor: ReturnType<typeof actorOf>) =>
      Effect.andThen(drained(forceDisableMfa(actor.id)), enroll({ actor })),
  ],
  [
    "別の要求が有効にする",
    "enabled",
    AlreadyEnabled,
    (actor: ReturnType<typeof actorOf>, headers: Headers, enrolled: Enrolled) =>
      drained(activate({ actor, headers, ...enrolled })),
  ],
] as const)(
  "コードを照合してから有効にするまでに%sと、有効化は実際の状態に合う失敗を返す",
  function* ([, name, expected, meanwhile]) {
    const user = yield* seedUser(`lost-${name}`);
    const actor = actorOf(user);
    const { headers } = yield* createSessionFor(user.id);
    const enrolled = yield* enrolledCode(actor);
    const enabling = yield* Deferred.make<void>();
    const changed = yield* Deferred.make<void>();
    const holdBeforeEnabling = mfaTotpRepoWith((live) => ({
      activateMfaTotp: (...args) =>
        live.activateMfaTotp(...args).pipe(waitBefore(enabling, changed)),
    }));
    const changing = Effect.gen(function* () {
      yield* Deferred.await(enabling);
      yield* meanwhile(actor, headers, enrolled);
    }).pipe(Effect.ensuring(Deferred.succeed(changed, undefined)));

    const [rejected] = yield* Effect.all(
      [
        Effect.flip(activate({ actor, headers, ...enrolled })).pipe(
          Effect.provide(holdBeforeEnabling),
          Effect.ensuring(Deferred.succeed(enabling, undefined)),
        ),
        changing,
      ],
      { concurrency: "unbounded" },
    );

    expect(rejected).toBeInstanceOf(expected);
  },
);
