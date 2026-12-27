declare const ttlKeyBrand: unique symbol;

export type TtlKey = string & { readonly [ttlKeyBrand]: "TtlKey" };
export type SessionTokenKey = string & { readonly [ttlKeyBrand]: "SessionTokenKey" };
export type StoredKey = TtlKey | SessionTokenKey;

export const OWN_KEY_PREFIXES = [
  "rate-limit:magic-link:ip",
  "rate-limit:magic-link:email",
  "rate-limit:canary:ip",
  "rate-limit:mfa-challenge:ip",
  "rate-limit:mfa-challenge-status:ip",
  "rate-limit:mfa-attempt",
  "rate-limit:passkey-management",
  "rate-limit:passkey-sign-in:ip",
  "rate-limit:client-report:ip",
  "passkey:registration-challenge",
  "passkey:sign-in-challenge",
  "invitation_rate",
  "invitation_rate_of_user",
  "mfa:disable-attempts",
  "mfa:login-challenge-attempts",
  "mfa:login-challenge",
  "mfa:login-attempts-of-user",
  "health",
] as const;

export type OwnKeyPrefix = (typeof OWN_KEY_PREFIXES)[number];

export const ownKey = (prefix: OwnKeyPrefix, subject: string): TtlKey =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自前の key の印は ownKey だけが付ける
  `${prefix}:${subject}` as TtlKey;

export const HEALTH_PING_KEY = ownKey("health", "ping");

export const SESSION_INDEX_PREFIX = "active-sessions-";
export const VERIFICATION_PREFIX = "verification:";
export const REVOKED_SESSIONS_PREFIX = "revoked-sessions-before-";

const SESSION_TOKEN = /^[A-Za-z0-9]{32}$/;

const hasSubjectAfter = (key: string, prefix: string) =>
  key.startsWith(prefix) && key.length > prefix.length;

export const isSessionToken = (value: unknown): value is string =>
  typeof value === "string" && SESSION_TOKEN.test(value);

export const betterAuthKey = (key: string): StoredKey | null =>
  isSessionToken(key) ||
  hasSubjectAfter(key, SESSION_INDEX_PREFIX) ||
  hasSubjectAfter(key, VERIFICATION_PREFIX) ||
  hasSubjectAfter(key, REVOKED_SESSIONS_PREFIX)
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- better-auth の key の印は形を確かめた betterAuthKey だけが付ける
      (key as StoredKey)
    : null;

export const isSessionTokenKey = (key: StoredKey): key is SessionTokenKey => isSessionToken(key);

export const isSessionIndexKey = (key: TtlKey): boolean => key.startsWith(SESSION_INDEX_PREFIX);
