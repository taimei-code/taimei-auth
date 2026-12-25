import type { AccountPagePath } from "../account-paths";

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
