import { expect, test } from "bun:test";
import { Match } from "effect";
import type { LoginChallengeCookie } from "../../mfa/totp/login-challenge";
import type { ChallengeDecision } from "../mfa-challenge";

declare const cookie: LoginChallengeCookie;
declare const decision: ChallengeDecision;

const challengeWithCookie = (): ChallengeDecision => ({ _tag: "Challenge", cookie });
const challengeWithoutCookie = (): ChallengeDecision => ({
  _tag: "Challenge",
  // @ts-expect-error チャレンジの cookie 無しの Challenge は書けない
  cookie: null,
});

const knownRefusal = (): ChallengeDecision => ({ _tag: "Refuse", reason: "IssueFailed" });
const unknownRefusal = (): ChallengeDecision => ({
  _tag: "Refuse",
  // @ts-expect-error 決まっていない理由の Refuse は書けない
  reason: "Unknown",
});

const allHandled = () =>
  Match.valueTags(decision, { Pass: () => 0, Challenge: () => 1, Refuse: () => 2 });
const refuseUnhandled = () => {
  // @ts-expect-error 決定の 3 種類のうち 1 つを扱わない分岐は書けない
  Match.valueTags(decision, { Pass: () => 0, Challenge: () => 1 });
};

test("決定の 3 状態は、cookie の無い Challenge と決まっていない理由と扱い忘れを書けない (型の検査は typecheck が行う)", () => {
  expect([challengeWithCookie, challengeWithoutCookie, knownRefusal, unknownRefusal]).toBeArray();
  expect([allHandled, refuseUnhandled]).toBeArray();
});
