import { Clock, Context, Effect, Layer } from "effect";
import { Resend } from "resend";
import { ACCOUNT_HOME_PATH, ACCOUNT_SECURITY_PATH } from "../account-paths";
import { EmailError, timeoutAsBoundary, tryEmail } from "../errors";
import {
  accountPageUrl,
  getAbuseInfoUrl,
  getAppName,
  getInvitationFromEmail,
  getMagicLinkFromEmail,
  getSecurityFromEmail,
  getSupportEmail,
  getWelcomeFromEmail,
} from "./settings";
import { invitationEmail } from "./invitation";
import { type EmailBody, renderEmail } from "./layout";
import { magicLinkEmail } from "./magic-link";
import { mfaDisabledEmail } from "./mfa-disabled";
import { mfaEnabledEmail } from "./mfa-enabled";
import { type PasskeyChangedEmailParams, passkeyChangedEmail } from "./passkey-changed";
import type { DisplayText } from "./sanitize";
import { welcomeEmail } from "./welcome";

export type InvitationEmailParams = {
  inviteeEmail: string;
  url: string;
  companyName: DisplayText;
  inviterName: DisplayText;
  inviterEmail: DisplayText;
  roleLabel: string;
};

export class EmailSender extends Context.Service<
  EmailSender,
  {
    sendWelcome(email: string, userName: DisplayText): Effect.Effect<void, EmailError>;
    sendMagicLink(email: string, url: string): Effect.Effect<void, EmailError>;
    sendInvitation(params: InvitationEmailParams): Effect.Effect<void, EmailError>;
    sendMfaEnabled(email: string): Effect.Effect<void, EmailError>;
    sendMfaDisabled(email: string): Effect.Effect<void, EmailError>;
    sendPasskeyChanged(params: PasskeyChangedEmailParams): Effect.Effect<void, EmailError>;
  }
>()("taimei/EmailSender") {}

const withEmailTimeout = timeoutAsBoundary(EmailError, "10 seconds");

let resend: Resend | undefined;

const connectResend = () => {
  const apiKey = process.env.AUTH_RESEND_KEY;
  if (!apiKey) throw new Error("AUTH_RESEND_KEY is not configured. Please set it in .env file.");
  return new Resend(apiKey);
};

type EmailKind =
  | "magic link"
  | "welcome"
  | "invitation"
  | "mfa enabled"
  | "mfa disabled"
  | "passkey registered"
  | "passkey deleted";

type Letter = { from: string; to: string; subject: string; body: EmailBody };

const deliver = (kind: EmailKind, compose: (appName: string) => Letter) =>
  withEmailTimeout(
    Effect.gen(function* () {
      const { body, ...envelope } = compose(getAppName());
      const sentAt = new Date(yield* Clock.currentTimeMillis);
      const { html, text } = renderEmail(body, sentAt.getUTCFullYear());
      yield* tryEmail(async () => {
        resend ??= connectResend();
        const { error } = await resend.emails.send({ ...envelope, html, text });
        if (error) throw new Error(`Email sending failed: ${error.message}`, { cause: error });
      }).pipe(
        Effect.tapError((failure) =>
          Effect.logError(`Failed to send ${kind} email:`, failure.cause),
        ),
      );
    }),
  );

const deliverSecurityNotification = (
  to: string,
  kind: EmailKind,
  buildBody: (props: { appName: string; securityUrl: string; supportEmail: string }) => EmailBody,
) =>
  deliver(kind, (appName) => {
    const body = buildBody({
      appName,
      securityUrl: accountPageUrl(ACCOUNT_SECURITY_PATH),
      supportEmail: getSupportEmail(),
    });
    return { from: getSecurityFromEmail(), to, subject: `[${appName}] ${body.title}`, body };
  });

export const emailSenderLive = EmailSender.of({
  sendWelcome: (to, userName) =>
    deliver("welcome", (appName) => ({
      from: getWelcomeFromEmail(),
      to,
      subject: `${appName} へようこそ！`,
      body: welcomeEmail({ appName, userName, accountHomeUrl: accountPageUrl(ACCOUNT_HOME_PATH) }),
    })),
  sendMagicLink: (to, url) =>
    deliver("magic link", (appName) => ({
      from: getMagicLinkFromEmail(),
      to,
      subject: `${appName} へのログインリンク`,
      body: magicLinkEmail({ url, appName }),
    })),
  sendInvitation: (params) =>
    deliver("invitation", (appName) => ({
      from: getInvitationFromEmail(),
      to: params.inviteeEmail,
      subject: `[${appName}] ${params.inviterName} さんから「${params.companyName}」への招待`,
      body: invitationEmail({
        ...params,
        appName,
        supportEmail: getSupportEmail(),
        abuseUrl: getAbuseInfoUrl(),
      }),
    })),
  sendMfaEnabled: (to) => deliverSecurityNotification(to, "mfa enabled", mfaEnabledEmail),
  sendMfaDisabled: (to) => deliverSecurityNotification(to, "mfa disabled", mfaDisabledEmail),
  sendPasskeyChanged: ({ email, ...detail }) =>
    deliverSecurityNotification(email, `passkey ${detail.change}`, (props) =>
      passkeyChangedEmail({ ...props, ...detail }),
    ),
});

export const EmailSenderLive: Layer.Layer<EmailSender> = Layer.succeed(
  EmailSender,
  emailSenderLive,
);
