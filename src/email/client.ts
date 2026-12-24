import { Clock, Effect } from "effect";
import { Resend } from "resend";
import type { AccountPagePath } from "../account-paths";
import { tryEmail } from "../errors";
import { type EmailBody, renderEmail } from "./layout";

let resendInstance: Resend | null = null;

export type EmailKind =
  | "magic link"
  | "welcome"
  | "invitation"
  | "mfa enabled"
  | "mfa disabled"
  | "passkey registered"
  | "passkey deleted";

export const renderAndSendEmail = Effect.fnUntraced(function* (params: {
  from: string;
  to: string;
  subject: string;
  body: EmailBody;
  kind: EmailKind;
}) {
  const sentAt = new Date(yield* Clock.currentTimeMillis);
  const { html, text } = renderEmail(params.body, sentAt.getUTCFullYear());

  yield* tryEmail(async () => {
    const { error } = await getResendClient().emails.send({
      from: params.from,
      to: params.to,
      subject: params.subject,
      html,
      text,
    });
    if (error) throw new Error(`Email sending failed: ${error.message}`, { cause: error });
  }).pipe(
    Effect.tapError((failure) =>
      Effect.logError(`Failed to send ${params.kind} email:`, failure.cause),
    ),
  );
});

function getResendClient(): Resend {
  if (!resendInstance) {
    const apiKey = process.env.AUTH_RESEND_KEY;

    if (!apiKey) {
      throw new Error("AUTH_RESEND_KEY is not configured. Please set it in .env file.");
    }

    resendInstance = new Resend(apiKey);
  }

  return resendInstance;
}

const envOr = (key: string, fallback: string): string => process.env[key] || fallback;

export const getWelcomeFromEmail = () => envOr("AUTH_FROM_EMAIL_WELCOME", "onboarding@resend.dev");
export const getMagicLinkFromEmail = () =>
  envOr("AUTH_FROM_EMAIL_MAGIC_LINK", "onboarding@resend.dev");
export const getInvitationFromEmail = () =>
  envOr("AUTH_FROM_EMAIL_INVITATION", "onboarding@resend.dev");
export const getSecurityFromEmail = () =>
  envOr("AUTH_FROM_EMAIL_SECURITY", "onboarding@resend.dev");
export const getSupportEmail = () => envOr("AUTH_SUPPORT_EMAIL", "support@taimei-code.com");
export const getAbuseInfoUrl = () =>
  envOr("AUTH_ABUSE_INFO_URL", "https://taimei-code.com/security");
export const getAppName = () => envOr("APP_NAME", "taimei");
export const getAppUrl = () => envOr("AUTH_SERVICE_URL", "http://localhost:3100");
export const accountPageUrl = (path: AccountPagePath) => `${getAppUrl()}${path}`;
