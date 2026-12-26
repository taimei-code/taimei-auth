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
import { type Inviter, invitationEmail, invitationTitle } from "./invitation";
import { type EmailBody, renderEmail } from "./layout";
import { magicLinkEmail } from "./magic-link";
import { mfaDisabledEmail } from "./mfa-disabled";
import { mfaEnabledEmail } from "./mfa-enabled";
import { type PasskeyChangeDetail, passkeyChangedEmail } from "./passkey-changed";
import type { DisplayText } from "./sanitize";
import { welcomeEmail } from "./welcome";

export type Mail =
  | { readonly _tag: "Welcome"; readonly to: string; readonly userName: DisplayText }
  | { readonly _tag: "MagicLink"; readonly to: string; readonly url: string }
  | ({ readonly _tag: "Invitation"; readonly to: string } & InvitationDetail);

export type SecurityNotice =
  | { readonly _tag: "MfaEnabled"; readonly to: string }
  | { readonly _tag: "MfaDisabled"; readonly to: string }
  | ({ readonly _tag: "PasskeyChanged"; readonly to: string } & PasskeyChangeDetail);

export type InvitationDetail = {
  readonly url: string;
  readonly companyName: DisplayText;
  readonly inviter: Inviter | null;
  readonly roleLabel: string;
};

export class EmailSender extends Context.Service<
  EmailSender,
  {
    send(mail: Mail): Effect.Effect<void, EmailError>;
    sendSecurityNotice(notice: SecurityNotice): Effect.Effect<void, EmailError>;
  }
>()("taimei/EmailSender") {}

const withEmailTimeout = timeoutAsBoundary(EmailError, "10 seconds");

let resend: Resend | undefined;

const connectResend = () => {
  const apiKey = process.env.AUTH_RESEND_KEY;
  if (!apiKey) throw new Error("AUTH_RESEND_KEY is not configured. Please set it in .env file.");
  return new Resend(apiKey);
};

type Letter = { label: string; from: string; subject: string; body: EmailBody };

const securityLetter = (
  label: string,
  appName: string,
  buildBody: (props: { appName: string; securityUrl: string; supportEmail: string }) => EmailBody,
): Letter => {
  const body = buildBody({
    appName,
    securityUrl: accountPageUrl(ACCOUNT_SECURITY_PATH),
    supportEmail: getSupportEmail(),
  });
  return { label, from: getSecurityFromEmail(), subject: `[${appName}] ${body.title}`, body };
};

const letterOf = (mail: Mail | SecurityNotice, appName: string): Letter => {
  switch (mail._tag) {
    case "Welcome":
      return {
        label: "welcome",
        from: getWelcomeFromEmail(),
        subject: `${appName} へようこそ！`,
        body: welcomeEmail({
          appName,
          userName: mail.userName,
          accountHomeUrl: accountPageUrl(ACCOUNT_HOME_PATH),
        }),
      };
    case "MagicLink":
      return {
        label: "magic link",
        from: getMagicLinkFromEmail(),
        subject: `${appName} へのログインリンク`,
        body: magicLinkEmail({ url: mail.url, appName }),
      };
    case "Invitation":
      return {
        label: "invitation",
        from: getInvitationFromEmail(),
        subject: `[${appName}] ${invitationTitle(mail)}`,
        body: invitationEmail({
          ...mail,
          inviteeEmail: mail.to,
          appName,
          supportEmail: getSupportEmail(),
          abuseUrl: getAbuseInfoUrl(),
        }),
      };
    case "MfaEnabled":
      return securityLetter("mfa enabled", appName, mfaEnabledEmail);
    case "MfaDisabled":
      return securityLetter("mfa disabled", appName, mfaDisabledEmail);
    case "PasskeyChanged":
      return securityLetter(`passkey ${mail.change}`, appName, (props) =>
        passkeyChangedEmail({ ...props, change: mail.change, providerName: mail.providerName }),
      );
  }
};

const deliver = (mail: Mail | SecurityNotice) =>
  withEmailTimeout(
    Effect.gen(function* () {
      const { label, body, ...envelope } = letterOf(mail, getAppName());
      const sentAt = new Date(yield* Clock.currentTimeMillis);
      const { html, text } = renderEmail(body, sentAt.getUTCFullYear());
      yield* tryEmail(async () => {
        resend ??= connectResend();
        const { error } = await resend.emails.send({ ...envelope, to: mail.to, html, text });
        if (error) throw new Error(`Email sending failed: ${error.message}`, { cause: error });
      }).pipe(
        Effect.tapError((failure) =>
          Effect.logError(`Failed to send ${label} email:`, failure.cause),
        ),
      );
    }),
  );

export const emailSenderLive = EmailSender.of({ send: deliver, sendSecurityNotice: deliver });

export const EmailSenderLive: Layer.Layer<EmailSender> = Layer.succeed(
  EmailSender,
  emailSenderLive,
);
