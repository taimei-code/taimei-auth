export const ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;
export type Role = (typeof ROLES)[number];

export const INVITATION_STATUSES = ["PENDING", "ACCEPTED", "REVOKED"] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const INVITATION_STATUS_TIMESTAMPS = {
  PENDING: { acceptedAt: false, revokedAt: false, usedAt: false },
  ACCEPTED: { acceptedAt: true, revokedAt: false, usedAt: true },
  REVOKED: { acceptedAt: false, revokedAt: true, usedAt: true },
} as const satisfies Record<
  InvitationStatus,
  Record<"acceptedAt" | "revokedAt" | "usedAt", boolean>
>;

export const ACTIVATION_STATUSES = ["ACTIVE", "DELETED"] as const;
export type ActivationStatus = (typeof ACTIVATION_STATUSES)[number];

export const ACTIVATION_STATUS_HAS_DELETED_AT = {
  ACTIVE: false,
  DELETED: true,
} as const satisfies Record<ActivationStatus, boolean>;

export const ORG_CODES = ["PERSONAL", "CORPORATE"] as const;
export type OrgCode = (typeof ORG_CODES)[number];

export type ReauthenticationOperation = "mfa_enroll" | "mfa_activate" | "passkey_register";

export const PASSKEY_TRANSPORTS = [
  "ble",
  "cable",
  "hybrid",
  "internal",
  "nfc",
  "smart-card",
  "usb",
] as const;
export type PasskeyTransport = (typeof PASSKEY_TRANSPORTS)[number];

const PASSKEY_CREDENTIAL_ID_MAX_BYTES = 1023;
export const PASSKEY_CREDENTIAL_ID_MAX_BASE64URL_LENGTH = Math.ceil(
  (PASSKEY_CREDENTIAL_ID_MAX_BYTES * 4) / 3,
);

export const PASSKEY_LIMIT = 10;
