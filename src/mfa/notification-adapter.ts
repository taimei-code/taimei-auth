import { Effect } from "effect";
import { type NotificationComponent, notifyInBackground } from "../email/notify-in-background";
import { EmailSender } from "../email/sender";
import { captureCauseAs } from "../sentry";

const MFA_NOTIFICATION: NotificationComponent = "mfa-notification";

export const notifyMfaEnabled = (email: string) =>
  notifyInBackground(MFA_NOTIFICATION, (sender) =>
    sender.sendSecurityNotice({ _tag: "MfaEnabled", to: email }),
  );

export const notifyMfaDisabled = (email: string) =>
  notifyInBackground(MFA_NOTIFICATION, (sender) =>
    sender.sendSecurityNotice({ _tag: "MfaDisabled", to: email }),
  );

const capturedAsNotNotified = captureCauseAs(false, { tags: { component: MFA_NOTIFICATION } });

export const notifyMfaDisabledForManagement = Effect.fnUntraced(function* (email: string) {
  const sender = yield* EmailSender;
  return yield* sender.sendSecurityNotice({ _tag: "MfaDisabled", to: email }).pipe(
    Effect.as(true),
    Effect.catch(capturedAsNotNotified),
    Effect.catchDefect((defect) => capturedAsNotNotified({ cause: defect })),
  );
});
