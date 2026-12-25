import { describe, expect, mock, test } from "bun:test";
import { Effect, Layer } from "effect";
import { AuditLog } from "../../repositories";
import { EmailSender } from "../../email/sender";
import { EmailError } from "../../errors";
import { WELCOME_EMAIL_LOG } from "../../../testing/local-delivery-log";
import { auditPayloadOf, auditRowsFor, drained, partial } from "../../__tests__/live-runner";
import { dbSuite } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import {
  issuedSessionCookieCount,
  loginWithMagicLink,
  TEST_CLIENT_IP,
  TEST_USER_AGENT,
} from "../../__tests__/session-helpers";
import { seedUser, TestDb } from "../../__tests__/test-db";
import { NEW_USER_THRESHOLD_MS, observeSignInProgram } from "../sign-in-observer";

const { it } = dbSuite("mfa-observer-");
const CONSUMER_CALLBACK = "https://app.example.com/dashboard";

describe("一次認証の後のログインの観測", () => {
  it.each([
    ["作ったばかりの user", 0, 1],
    ["前からいる user", NEW_USER_THRESHOLD_MS * 6, 0],
  ])("%sの Magic Link のログインは callbackURL へ移って session ができ、sign_in を 1 件記帳し、welcome メールは新規の user にだけ送る", function* ([
    ,
    ageMs,
    welcomes,
  ]) {
    const user = yield* seedUser(`login-${ageMs}`);
    yield* TestDb.use((db) => db.setUserCreatedAt(user.id, new Date(Date.now() - ageMs)));

    const login = yield* loginWithMagicLink({
      email: user.email,
      callbackURL: CONSUMER_CALLBACK,
    });

    expect(login.location?.toString()).toBe(CONSUMER_CALLBACK);
    expect(yield* issuedSessionCookieCount(login.response.headers)).toBe(1);
    expect((yield* auditRowsFor(user.id, "sign_in")).map(auditPayloadOf)).toEqual([
      { method: "magic_link", ip: TEST_CLIENT_IP, userAgent: TEST_USER_AGENT },
    ]);
    expect(login.logs.filter((line) => line.includes(WELCOME_EMAIL_LOG))).toEqual<unknown>(
      Array.from({ length: welcomes }, () => expect.stringContaining(user.email)),
    );
  });
});

const observingNewUser = (sendWelcome: EmailSender["Service"]["sendWelcome"]) =>
  Effect.provide(
    observeSignInProgram({
      user: { id: "u1", email: "u1@example.com", name: "U", createdAt: new Date() },
      route: { _tag: "Mapped", method: "magic_link" },
      headers: null,
    }),
    Layer.mergeAll(
      Layer.succeed(EmailSender, partial<EmailSender["Service"]>({ sendWelcome })),
      Layer.succeed(AuditLog, partial<AuditLog["Service"]>({ appendAuditLog: () => Effect.void })),
    ),
  );

describe("welcome メールの送信", () => {
  const sentry = recordSentry();

  test("新規 user への welcome の送信失敗は観測を失敗させず、Sentry の warning に残る", async () => {
    const cause = new Error("resend down");

    await Effect.runPromise(
      drained(observingNewUser(() => Effect.fail(new EmailError({ cause })))),
    );

    expect(sentry.exceptions).toEqual<unknown>([
      [cause, expect.objectContaining({ level: "warning", tags: { component: "welcome-email" } })],
    ]);
  });

  test("welcome の送信が返らないうちに観測は終わる (ログインの応答を待たせない)", async () => {
    const delivery = Promise.withResolvers<void>();
    const sendWelcome = mock(() => Effect.promise(() => delivery.promise));

    await Effect.runPromise(observingNewUser(sendWelcome));

    expect(sendWelcome).toHaveBeenCalledTimes(1);
    delivery.resolve();
  });
});
