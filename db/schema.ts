import {
  pgTable,
  timestamp,
  text,
  uniqueIndex,
  index,
  boolean,
  integer,
  bigint,
  jsonb,
  check,
  customType,
} from "drizzle-orm/pg-core";
import { type AnyColumn, inArray, relations, sql } from "drizzle-orm";
import {
  ACTIVATION_STATUS_HAS_DELETED_AT,
  ACTIVATION_STATUSES,
  INVITATION_STATUS_TIMESTAMPS,
  INVITATION_STATUSES,
  ORG_CODES,
  PASSKEY_CREDENTIAL_ID_MAX_BASE64URL_LENGTH,
  PASSKEY_TRANSPORTS,
  ROLES,
  type ActivationStatus,
  type InvitationStatus,
  type OrgCode,
  type PasskeyTransport,
  type Role,
} from "./enums";

export type { ActivationStatus, InvitationStatus, OrgCode, Role } from "./enums";

const activationStatusDeletedAtCheck = (activationStatus: AnyColumn, deletedAt: AnyColumn) =>
  check(
    "company_activation_status_deleted_at_check",
    sql
      .join(
        ACTIVATION_STATUSES.map((status) =>
          ACTIVATION_STATUS_HAS_DELETED_AT[status]
            ? sql`(${activationStatus} = ${status} AND ${deletedAt} IS NOT NULL)`
            : sql`(${activationStatus} = ${status} AND ${deletedAt} IS NULL)`,
        ),
        sql` OR `,
      )
      .inlineParams(),
  );

export const company = pgTable(
  "company",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    orgCode: text("org_code").$type<OrgCode>().notNull(),
    activationStatus: text("activation_status")
      .$type<ActivationStatus>()
      .notNull()
      .default("ACTIVE"),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check("company_org_code_check", inArray(table.orgCode, ORG_CODES).inlineParams()),
    activationStatusDeletedAtCheck(table.activationStatus, table.deletedAt),
  ],
);

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    revision: integer("revision").notNull().default(0),
    lastUsedCompanyId: text("last_used_company_id").references(() => company.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("user_email_key").using("btree", table.email.asc().nullsLast().op("text_ops")),
  ],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    revokedAt: timestamp("revoked_at"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    currentCompanyId: text("current_company_id").references(() => company.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    index("session_userId_idx").on(table.userId),
    index("session_revoked_at_idx").on(table.revokedAt),
  ],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey().notNull(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey().notNull(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const mfaTotp = pgTable("mfa_totp", {
  userId: text("user_id")
    .primaryKey()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  enrollmentId: text("enrollment_id").notNull(),
  secretCiphertext: text("secret_ciphertext").notNull(),
  secretIv: text("secret_iv").notNull(),
  keyVersion: integer("key_version").notNull(),
  verifiedAt: timestamp("verified_at"),
  lastUsedTimestep: bigint("last_used_timestep", { mode: "number" }).default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const mfaRecoveryCode = pgTable(
  "mfa_recovery_code",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    codeCiphertext: text("code_ciphertext").notNull(),
    codeIv: text("code_iv").notNull(),
    keyVersion: integer("key_version").notNull(),
    usedAt: timestamp("used_at"),
  },
  (table) => [index("mfa_recovery_code_user_id_idx").on(table.userId)],
);

const bytes = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (value) => new Uint8Array(value),
});

export const passkey = pgTable(
  "passkey",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull(),
    publicKey: bytes("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    aaguid: text("aaguid").notNull(),
    transports: text("transports").array().$type<PasskeyTransport[]>().notNull().default([]),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at"),
  },
  (table) => [
    uniqueIndex("passkey_credential_id_key").on(table.credentialId),
    index("passkey_user_id_idx").on(table.userId),
    check(
      "passkey_transports_check",
      sql`${table.transports} <@ ARRAY[${sql.join(
        PASSKEY_TRANSPORTS.map((transport) => sql`${transport}`),
        sql`, `,
      )}]::text[]`.inlineParams(),
    ),
    check(
      "passkey_credential_id_length_check",
      sql`char_length(${table.credentialId}) <= ${PASSKEY_CREDENTIAL_ID_MAX_BASE64URL_LENGTH}`.inlineParams(),
    ),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey().notNull(),
    eventType: text("event_type").notNull(),
    userId: text("user_id").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("audit_log_user_id_idx").on(table.userId),
    index("audit_log_created_at_idx").on(table.createdAt.desc()),
  ],
);

export const membership = pgTable(
  "membership",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "restrict" }),
    role: text("role").$type<Role>().notNull(),
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("membership_user_company_key").on(table.userId, table.companyId),
    index("membership_company_id_idx").on(table.companyId),
    index("membership_user_id_idx").on(table.userId),
    check("membership_role_check", inArray(table.role, ROLES).inlineParams()),
  ],
);

export const invitation = pgTable(
  "invitation",
  {
    id: text("id").primaryKey().notNull(),
    companyId: text("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<Role>().notNull(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    status: text("status").$type<InvitationStatus>().notNull().default("PENDING"),
    acceptedAt: timestamp("accepted_at"),
    revokedAt: timestamp("revoked_at"),
    usedAt: timestamp("used_at"),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("invitation_company_id_idx").on(table.companyId),
    index("invitation_email_idx").on(table.email),
    check("invitation_role_check", inArray(table.role, ROLES).inlineParams()),
    check(
      "invitation_status_timestamps_check",
      sql
        .join(
          INVITATION_STATUSES.map((status) => {
            const present = INVITATION_STATUS_TIMESTAMPS[status];
            const nullness = (column: AnyColumn, isPresent: boolean) =>
              isPresent ? sql`${column} IS NOT NULL` : sql`${column} IS NULL`;
            return sql`(${table.status} = ${status} AND ${nullness(table.acceptedAt, present.acceptedAt)} AND ${nullness(table.revokedAt, present.revokedAt)} AND ${nullness(table.usedAt, present.usedAt)})`;
          }),
          sql` OR `,
        )
        .inlineParams(),
    ),
  ],
);

export const userRelations = relations(user, ({ many, one }) => ({
  sessions: many(session),
  accounts: many(account),
  memberships: many(membership),
  lastUsedCompany: one(company, {
    fields: [user.lastUsedCompanyId],
    references: [company.id],
  }),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
  currentCompany: one(company, {
    fields: [session.currentCompanyId],
    references: [company.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const companyRelations = relations(company, ({ many }) => ({
  memberships: many(membership),
  invitations: many(invitation),
}));

export const membershipRelations = relations(membership, ({ one }) => ({
  user: one(user, {
    fields: [membership.userId],
    references: [user.id],
  }),
  company: one(company, {
    fields: [membership.companyId],
    references: [company.id],
  }),
}));

export const invitationRelations = relations(invitation, ({ one }) => ({
  company: one(company, {
    fields: [invitation.companyId],
    references: [company.id],
  }),
  invitedBy: one(user, {
    fields: [invitation.invitedByUserId],
    references: [user.id],
  }),
}));
