import { expect, spyOn } from "bun:test";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { AuthApi } from "../auth-service";
import {
  issueTestChallenge,
  seedMfaUser,
  secretFromTotpUri,
  totpCode,
  wrongTotpCode,
} from "../mfa/__tests__/helpers";
import { activate } from "../mfa/totp/activate-mfa";
import { completeLoginChallenge } from "../mfa/totp/complete-login-challenge";
import { disable } from "../mfa/totp/disable-mfa";
import { enroll } from "../mfa/totp/enroll-mfa";
import type { MfaCodeKind } from "../mfa/mfa-contract";
import { SessionIndexJson } from "../session-index";
import { drained, envForEachTest } from "./live-runner";
import { dbSuite } from "./scenario";
import {
  actorOf,
  browserCookieHeaders,
  callAuth,
  createSessionFor,
  followMagicLink,
  requestMagicLink,
  sessionUserIdOf,
} from "./session-helpers";
import { recordSentry } from "./sentry-recorder";
import { seedUser } from "./test-db";
import { betterAuthKeyOf, isSessionStored, testKvStore, testTtlStore } from "./test-ttl-store";

const { it } = dbSuite("sign-in-overlap-");
recordSentry();
envForEachTest({ APP_NAME: "taimei-test" });

const ROUNDS = 12;
const turnsToYield = Arbitrary.array(Arbitrary.schema(Schema.Literals([0, 1, 2, 5, 13, 34])), {
  minLength: 199,
  maxLength: 199,
});

const letOthersRun = async (turns: number) => {
  for (let turn = 0; turn < turns; turn += 1)
    await new Promise<void>((resolve) => void setImmediate(resolve));
};

const succeeds = <A, E, R>(operation: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
  operation.pipe(Effect.asVoid, Effect.orDie);

const watchedSessions = () => ({ ended: new Set<string>(), revived: new Set<string>() });
type WatchedSessions = ReturnType<typeof watchedSessions>;

const unevenlySlowStore = (turns: readonly number[], { ended, revived }: WatchedSessions) => {
  let calls = 0;
  const pause = () => letOthersRun(turns[calls++ % turns.length] ?? 0);
  const slowed =
    <Args extends unknown[], A>(live: (...args: Args) => Promise<A>) =>
    async (...args: Args) => {
      await pause();
      const answer = await live(...args);
      await pause();
      return answer;
    };
  const live = { ...testTtlStore };
  const spies = [
    spyOn(testTtlStore, "get").mockImplementation(slowed(live.get)),
    spyOn(testTtlStore, "getAndDelete").mockImplementation(slowed(live.getAndDelete)),
    spyOn(testTtlStore, "delete").mockImplementation(slowed(live.delete)),
    spyOn(testTtlStore, "writeSession").mockImplementation(
      slowed(async (key, value, ttlSeconds) => {
        const hadEnded = ended.has(key);
        await live.writeSession(key, value, ttlSeconds);
        if (hadEnded && (await live.get(key)) !== null) revived.add(key);
      }),
    ),
    spyOn(testTtlStore, "mergeSessionIndex").mockImplementation(slowed(live.mergeSessionIndex)),
    spyOn(testTtlStore, "incrementRateWindow").mockImplementation(slowed(live.incrementRateWindow)),
    spyOn(testTtlStore, "endSession").mockImplementation(
      slowed(async (key) => {
        await live.endSession(key);
        ended.add(key);
      }),
    ),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
};

const eachRound = Effect.fnUntraced(function* <E, R>(
  play: (
    round: number,
    whileSlow: <A, E2, R2>(
      program: Effect.Effect<A, E2, R2>,
      watched?: WatchedSessions,
    ) => Effect.Effect<A, E2, R2>,
  ) => Effect.Effect<readonly string[], E, R>,
) {
  const broken: string[] = [];
  const plans = yield* Arbitrary.sampleEffect(turnsToYield, { count: ROUNDS, seed: 1, size: 8 });
  for (const [round, plan] of plans.entries()) {
    const found = yield* play(round, (program, watched = watchedSessions()) =>
      Effect.acquireUseRelease(
        Effect.sync(() => unevenlySlowStore(plan, watched)),
        () => program,
        (restore) => Effect.sync(restore),
      ),
    );
    broken.push(...found.map((what) => `${round}: ${what}`));
  }
  return broken;
});

it("同時に送った正しいコードのうち、1 つのチャレンジで通るのは 1 つで、同じ TOTP と同じリカバリーコードも 1 つしか通らない", function* () {
  const broken = yield* eachRound((round, whileSlow) =>
    Effect.gen(function* () {
      const enabled = yield* seedMfaUser(`codes-${round}`);
      const issue = () =>
        issueTestChallenge({
          userId: enabled.user.id,
          redirectUrl: "/account",
          method: "magic_link",
        });
      const [first = "", second = "", third = ""] = enabled.recoveryCodes;
      const totp = yield* totpCode(enabled.secret);
      const codesOfChallenges: ReadonlyArray<readonly [MfaCodeKind, readonly string[]]> = [
        ["totp", [totp, totp]],
        ["totp", [totp, totp]],
        ["recovery_code", [first, second, third]],
        ["recovery_code", [first, second, first]],
      ];
      const sends = yield* Effect.forEach(codesOfChallenges, ([kind, codes]) =>
        Effect.map(issue(), (challenge) => codes.map((code) => ({ challenge, code, kind }))),
      ).pipe(Effect.map((perChallenge) => perChallenge.flat()));
      const answers = yield* whileSlow(
        Effect.forEach(
          sends,
          ({ challenge, code, kind }) =>
            completeLoginChallenge(challenge.headers, { code, kind }).pipe(
              Effect.as("passed" as const),
              Effect.catchTag(["ChallengeExpired", "InvalidCode"], () =>
                Effect.succeed("rejected" as const),
              ),
            ),
          { concurrency: "unbounded" },
        ),
      );
      const passed = sends.filter((_, n) => answers[n] === "passed");
      const isReused = <K>(keyOf: (send: (typeof sends)[number]) => K) =>
        new Set(passed.map(keyOf)).size < passed.length;
      const passedKinds = new Set(passed.map(({ kind }) => kind));
      return [
        ...(isReused(({ challenge }) => challenge) ? ["1 つのチャレンジが 2 回通った"] : []),
        ...(isReused(({ code }) => code) ? ["1 つのコードが 2 回通った"] : []),
        ...(passedKinds.size < 2 ? ["TOTP かリカバリーコードが 1 つも通らなかった"] : []),
      ];
    }),
  );

  expect(broken).toEqual([]);
});

it("同時に送った誤ったコードのうち、照合されるのは 5 つまでで、その後は正しいコードも通らない", function* () {
  const broken = yield* eachRound((round, whileSlow) =>
    Effect.gen(function* () {
      const enabled = yield* seedMfaUser(`wrong-${round}`);
      const { headers } = yield* issueTestChallenge({
        userId: enabled.user.id,
        redirectUrl: "/account",
        method: "magic_link",
      });
      const wrong = { code: yield* wrongTotpCode(enabled.secret), kind: "totp" as const };
      const right = { code: yield* totpCode(enabled.secret), kind: "totp" as const };
      const owner = { actor: enabled.actor, headers: enabled.session.headers };
      const invalid = <A, E extends { readonly _tag: string }, R>(send: Effect.Effect<A, E, R>) =>
        Effect.map(
          Effect.all(
            Array.from({ length: 9 }, () => Effect.flip(send)),
            { concurrency: "unbounded" },
          ),
          (failures) => failures.filter(({ _tag }) => _tag === "InvalidCode").length,
        );
      return yield* whileSlow(
        Effect.gen(function* () {
          const loginGuesses = yield* invalid(completeLoginChallenge(headers, wrong));
          const login = yield* Effect.exit(completeLoginChallenge(headers, right));
          const disableGuesses = yield* invalid(disable({ ...owner, ...wrong }));
          const disabling = yield* Effect.exit(disable({ ...owner, ...right }));
          return [
            ...(loginGuesses > 4 ? ["ログインで 5 回を超えて照合した"] : []),
            ...(disableGuesses > 5 ? ["無効化で 5 回を超えて照合した"] : []),
            ...(loginGuesses === 0 || disableGuesses === 0 ? ["1 つも照合しなかった"] : []),
            ...(Exit.isSuccess(login) ? ["枠を使い切ったチャレンジでログインできた"] : []),
            ...(Exit.isSuccess(disabling) ? ["枠を使い切った後に無効化できた"] : []),
          ];
        }),
      );
    }),
  );

  expect(broken).toEqual([]);
});

it("MFA の有効化にログイン、名前の変更、ログアウト、ほかの session の失効が重なっても、終えた session は戻らず、第二要素の無い session は残らず、有効化した session は残る", function* () {
  const broken = yield* eachRound((round, whileSlow) =>
    Effect.gen(function* () {
      const user = yield* seedUser(`sessions-${round}`);
      const actor = actorOf(user);
      const mine = yield* createSessionFor(user.id);
      const other = yield* createSessionFor(user.id);
      const last = yield* createSessionFor(user.id);
      const { totpUri, enrollmentId } = yield* enroll({ actor });
      const code = yield* totpCode(secretFromTotpUri(totpUri));
      const callbackURL = "http://localhost:3100/account";
      const links = [
        yield* requestMagicLink({ email: user.email, callbackURL }),
        yield* requestMagicLink({ email: user.email, callbackURL }),
      ];
      const watched = watchedSessions();
      const logins: Headers[] = [];
      const operations = [
        succeeds(drained(activate({ actor, headers: mine.headers, enrollmentId, code }))),
        succeeds(AuthApi.use((authApi) => authApi.signOut(last.headers))),
        succeeds(AuthApi.use((authApi) => authApi.revokeOtherSessions(mine.headers))),
        ...links.map((link) =>
          Effect.map(
            followMagicLink(link),
            ({ response }) => void logins.push(browserCookieHeaders(response)),
          ),
        ),
        ...[mine, other, last].map((session, n) =>
          Effect.asVoid(callAuth("update-user", session.headers, { name: `name-${n}` })),
        ),
      ];
      yield* whileSlow(
        Effect.forEach(
          operations,
          (operation, n) =>
            Effect.promise(() => letOthersRun(((n * 7 + round * 5) % 11) * 8)).pipe(
              Effect.andThen(operation),
            ),
          { concurrency: "unbounded" },
        ),
        watched,
      );

      const found = [...watched.revived].map(() => "終えた session が有効に戻った");
      for (const { token } of [other, last])
        if (!watched.ended.has(token)) found.push("失効させた session を、終えた印なしで消した");
      for (const headers of [other.headers, last.headers, ...logins])
        if ((yield* sessionUserIdOf(headers)) !== undefined)
          found.push("第二要素の無い session が残った");
      const index = testKvStore.get(betterAuthKeyOf(`active-sessions-${user.id}`));
      const listed = yield* Schema.decodeUnknownEffect(SessionIndexJson)(index);
      if (
        !(yield* isSessionStored(mine.token)) ||
        !listed.some(({ token }) => token === mine.token)
      )
        found.push("有効化した session が残っていない");
      return found;
    }),
  );

  expect(broken).toEqual([]);
});
