import { Effect } from "effect";
import { runInBackground } from "../background";
import { captureCause } from "../sentry";
import { EmailSender } from "./sender";

export type NotificationComponent = "mfa-notification" | "passkey-notification";

export const notifyInBackground = (
  component: NotificationComponent,
  send: (sender: EmailSender["Service"]) => Effect.Effect<void, { readonly cause: unknown }>,
) =>
  EmailSender.use((sender) =>
    runInBackground(send(sender).pipe(Effect.catch(captureCause({ tags: { component } })))),
  );
