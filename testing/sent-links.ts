import { Effect, Layer } from "effect";
import { AuthApi } from "../src/auth-service";
import { EmailSender } from "../src/email/sender";
import {
  invitationLogLine,
  magicLinkLogLine,
  mfaNotificationLogLine,
  passkeyNotificationLogLine,
  WELCOME_EMAIL_LOG,
} from "./local-delivery-log";

type SentLink = { callbackURL: string | null; url: string };

const sentLinks = new Map<string, SentLink[]>();

const record = (email: string, url: string) =>
  Effect.sync(() => {
    const link = { callbackURL: new URL(url).searchParams.get("callbackURL"), url };
    const links = sentLinks.get(email);
    if (links) links.push(link);
    else sentLinks.set(email, [link]);
  });

const takeNewestLink = (email: string, matches: (link: SentLink) => boolean) =>
  Effect.sync(() => {
    const links = sentLinks.get(email) ?? [];
    const index = links.findLastIndex(matches);
    if (index === -1) return undefined;
    const [taken] = links.splice(index, 1);
    if (links.length === 0) sentLinks.delete(email);
    return taken?.url;
  });

export const takeSentLink = (email: string, callbackURL: string) =>
  takeNewestLink(email, (link) => link.callbackURL === callbackURL);

export const takeLatestSentLink = (email: string) => takeNewestLink(email, () => true);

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

const logLine = (line: string) => Effect.sync(() => console.log(line));

export const recordingEmailSenderService = EmailSender.of({
  sendWelcome: (email) => logLine(`${WELCOME_EMAIL_LOG} ${email}`),
  sendMagicLink: (email, url) =>
    record(email, url).pipe(Effect.andThen(logLine(magicLinkLogLine(email, url)))),
  sendInvitation: (params) =>
    record(params.inviteeEmail, params.url).pipe(
      Effect.andThen(logLine(invitationLogLine(params.inviteeEmail, params.url))),
    ),
  sendMfaEnabled: (email) => logLine(mfaNotificationLogLine("enabled", email)),
  sendMfaDisabled: (email) => logLine(mfaNotificationLogLine("disabled", email)),
  sendPasskeyChanged: ({ change, email }) => logLine(passkeyNotificationLogLine(change, email)),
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
