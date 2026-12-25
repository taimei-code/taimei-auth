import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { drained, partial } from "../../__tests__/live-runner";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { EmailSender } from "../../email/sender";
import { EmailError } from "../../errors";
import {
  notifyMfaDisabled,
  notifyMfaDisabledForManagement,
  notifyMfaEnabled,
} from "../notification-adapter";

const down = new EmailError({ cause: new Error("resend down") });
const defect = new Error("通知メールの組み立てで例外");

const NOTIFICATIONS = [
  ["有効化の通知", notifyMfaEnabled, undefined, undefined, "background"],
  ["無効化の通知", notifyMfaDisabled, undefined, undefined, "background"],
  ["management の同期の通知", notifyMfaDisabledForManagement, false, true, "mfa-notification"],
] as const;

type Notify = (typeof NOTIFICATIONS)[number][1];

const sendingWith = (notify: Notify, outcome: Effect.Effect<void, EmailError>) => {
  const sender = Layer.succeed(
    EmailSender,
    partial<EmailSender["Service"]>({
      sendMfaEnabled: () => outcome,
      sendMfaDisabled: () => outcome,
    }),
  );
  return Effect.runPromise(drained(Effect.provide(notify("u@example.com"), sender)));
};

describe("MFA の通知メール", () => {
  const sentry = recordSentry();
  const reported = () =>
    sentry.exceptions.map(([cause, context]) => [cause, context?.level, context?.tags?.component]);

  test.each(
    NOTIFICATIONS,
  )("%sは、送信の失敗でも型の無い例外でも操作を失敗させず、Sentry に warning で 1 件残す", async (_, notify, notSent, __, dyingComponent) => {
    expect<unknown>(await sendingWith(notify, Effect.fail(down))).toBe(notSent);
    expect(reported()).toEqual([[down.cause, "warning", "mfa-notification"]]);
    sentry.reset();

    expect<unknown>(await sendingWith(notify, Effect.die(defect))).toBe(notSent);
    expect(reported()).toEqual([[defect, "warning", dyingComponent]]);
  });

  test.each(
    NOTIFICATIONS,
  )("%sは、送信が成功すると Sentry に何も残さない", async (_, notify, __, sent) => {
    expect<unknown>(await sendingWith(notify, Effect.void)).toBe(sent);
    expect([...sentry.exceptions, ...sentry.messages]).toEqual([]);
  });
});
