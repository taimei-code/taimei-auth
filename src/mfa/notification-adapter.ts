import { Effect } from "effect";
import { type NotificationComponent, notifyInBackground } from "../email/notify-in-background";
import { EmailSender } from "../email/sender";
import { captureCauseAs } from "../sentry";

const MFA_NOTIFICATION: NotificationComponent = "mfa-notification";

export const notifyMfaEnabled = (email: string) =>
  notifyInBackground(MFA_NOTIFICATION, (sender) => sender.sendMfaEnabled(email));

export const notifyMfaDisabled = (email: string) =>
  notifyInBackground(MFA_NOTIFICATION, (sender) => sender.sendMfaDisabled(email));

const capturedAsNotNotified = captureCauseAs(false, { tags: { component: MFA_NOTIFICATION } });

export const notifyMfaDisabledForManagement = Effect.fnUntraced(function* (email: string) {
  const sender = yield* EmailSender;
  return yield* sender.sendMfaDisabled(email).pipe(
    Effect.as(true),
    Effect.catch(capturedAsNotNotified),
    Effect.catchDefect((defect) => capturedAsNotNotified({ cause: defect })),
  );
});
