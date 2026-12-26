import { Effect, Layer } from "effect";
import { AuthApi } from "../src/auth-service";
import { EmailSender, type Mail, type SecurityNotice } from "../src/email/sender";
import {
  invitationLogLine,
  magicLinkLogLine,
  mfaNotificationLogLine,
  passkeyNotificationLogLine,
  WELCOME_EMAIL_LOG,
} from "./local-delivery-log";

const sentLinks = new Map<string, string[]>();

const sentLinksKey = (email: string, callbackURL: string | null) =>
  JSON.stringify([email, callbackURL]);

const record = (email: string, url: string) =>
  Effect.sync(() => {
    const key = sentLinksKey(email, new URL(url).searchParams.get("callbackURL"));
    const urls = sentLinks.get(key);
    if (urls) urls.push(url);
    else sentLinks.set(key, [url]);
  });

export const takeSentLink = (email: string, callbackURL: string) =>
  Effect.sync(() => {
    const key = sentLinksKey(email, callbackURL);
    const urls = sentLinks.get(key);
    const url = urls?.pop();
    if (urls?.length === 0) sentLinks.delete(key);
    return url;
  });

export const magicLinkUrlFor = Effect.fnUntraced(function* (email: string, callbackURL: string) {
  yield* AuthApi.use((authApi) => authApi.signInMagicLink({ email, callbackURL }));
  const url = yield* takeSentLink(email, callbackURL);
  if (url === undefined) {
    return yield* Effect.die(
      new Error("no email to the user was recorded with the callbackURL of the Magic Link"),
    );
  }
  return url;
});

const logLineOf = (mail: Mail | SecurityNotice): string => {
  switch (mail._tag) {
    case "Welcome":
      return `${WELCOME_EMAIL_LOG} ${mail.to}`;
    case "MagicLink":
      return magicLinkLogLine(mail.to, mail.url);
    case "Invitation":
      return invitationLogLine(mail.to, mail.url);
    case "MfaEnabled":
      return mfaNotificationLogLine("enabled", mail.to);
    case "MfaDisabled":
      return mfaNotificationLogLine("disabled", mail.to);
    case "PasskeyChanged":
      return passkeyNotificationLogLine(mail.change, mail.to);
  }
};

const recorded = (mail: Mail | SecurityNotice) => {
  const log = Effect.sync(() => console.log(logLineOf(mail)));
  return "url" in mail ? record(mail.to, mail.url).pipe(Effect.andThen(log)) : log;
};

export const recordingEmailSenderService = EmailSender.of({
  send: recorded,
  sendSecurityNotice: recorded,
});

export const recordingEmailSender: Layer.Layer<EmailSender> = Layer.succeed(
  EmailSender,
  recordingEmailSenderService,
);

export type NonProductionEmail = {
  sender: Layer.Layer<EmailSender>;
  recordsEmailTo: (email: string) => boolean;
};

export const recordingEmail: NonProductionEmail = {
  sender: recordingEmailSender,
  recordsEmailTo: () => true,
};
