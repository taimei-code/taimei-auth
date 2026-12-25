import { afterEach, describe, expect, setSystemTime } from "bun:test";
import { Effect, Exit } from "effect";
import { dbSuite } from "../../__tests__/scenario";
import { ReauthenticationRequired } from "../../failures";
import { requireRecentSignIn } from "../reauthentication";
import { seedUser } from "../../__tests__/test-db";

const { it } = dbSuite("reauthentication-test-");

const ISSUED_AT = new Date("2026-11-24T00:00:00.000Z");

describe("再認証の時間窓", () => {
  afterEach(() => setSystemTime());

  it.each([
    ["ちょうど 10 分は通す", 600_000, Exit.void],
    ["10 分と 1 ミリ秒は拒む", 600_001, Exit.fail(new ReauthenticationRequired())],
  ] as const)("session の発行から%s", function* ([, elapsedMs, expected]) {
    const user = yield* seedUser(`boundary-${elapsedMs}`);
    setSystemTime(new Date(ISSUED_AT.getTime() + elapsedMs));

    const exit = yield* Effect.exit(
      requireRecentSignIn({
        actor: { id: user.id },
        session: { issuedAt: ISSUED_AT },
        operation: "mfa_enroll",
        headers: new Headers(),
      }),
    );

    expect(exit).toEqual<unknown>(expected);
  });
});
