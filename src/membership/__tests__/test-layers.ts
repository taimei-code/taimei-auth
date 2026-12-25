import { type Deferred, Duration, Effect, Layer } from "effect";
import type { AuditLogEntry } from "@/db/repositories/audit-log";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { MemberRow, MembershipRow, Role } from "@/db/repositories/membership";
import type { UserRow } from "@/db/repositories/user";
import { InvitationRepo, MembershipRepo, UserRepo } from "../../repositories";
import type { Session } from "../../auth";
import { AuthApi } from "../../auth-service";
import { AuthApiError, DbError } from "../../errors";
import { partial } from "../../__tests__/live-runner";
import { auditLogWith, authApiWith, holdBeforeCommit } from "../../__tests__/test-layers";
import { sessionCookieOf } from "../../session-cookie";

export const runOk = <A, E>(p: Effect.Effect<A, E>) => Effect.runPromise(p);

export type Membership = {
  userId: string;
  companyId: string;
  role: Role;
  userName?: string;
  userEmail?: string;
  joinedAt?: Date;
};

type SessionFixture = {
  readonly id?: string;
  readonly revision?: number;
  readonly email?: string;
};

const BETTER_AUTH_DEFAULT_SESSION_LIFETIME = Duration.days(7);

export const sessionOf = (
  userId: string,
  { id = `s-${userId}`, revision = 0, email = `${userId}@example.com` }: SessionFixture = {},
): Session => {
  const createdAt = new Date();
  return {
    session: {
      id,
      token: `token-${id}`,
      userId,
      createdAt,
      updatedAt: createdAt,
      expiresAt: new Date(
        createdAt.getTime() + Duration.toMillis(BETTER_AUTH_DEFAULT_SESSION_LIFETIME),
      ),
    },
    user: {
      id: userId,
      email,
      emailVerified: true,
      name: userId,
      revision,
      createdAt,
      updatedAt: createdAt,
    },
  };
};

type UserRowFixture = {
  readonly email?: string;
  readonly revision?: number;
  readonly lastUsedCompanyId?: string | null;
};

export const userRowOf = (
  id: string,
  { email = `${id}@example.com`, revision = 0, lastUsedCompanyId = null }: UserRowFixture = {},
): UserRow => {
  const createdAt = new Date();
  return {
    id,
    name: id,
    email,
    emailVerified: true,
    image: null,
    revision,
    lastUsedCompanyId,
    createdAt,
    updatedAt: createdAt,
  };
};

export const authLayer = (
  getSession: (headers: Headers) => Effect.Effect<Session | null, AuthApiError> | Session | null,
  signOut: (headers: Headers) => Effect.Effect<Headers, AuthApiError> = () =>
    Effect.succeed(new Headers()),
): Layer.Layer<AuthApi> =>
  authApiWith(() => ({
    getSession: (headers) => {
      const r = getSession(headers);
      return Effect.isEffect(r) ? r : Effect.succeed(r);
    },
    signOut,
  }));

export const authFailing = (cause: unknown): Layer.Layer<AuthApi> =>
  authLayer(() => Effect.fail(new AuthApiError({ cause })));

export const userRepoLayer = (users: UserRow[]): Layer.Layer<UserRepo> =>
  Layer.succeed(
    UserRepo,
    partial<UserRepo["Service"]>({
      findUserById: (id) => Effect.succeed(users.find((u) => u.id === id)),
    }),
  );

export const userRepoFailing = (cause: unknown): Layer.Layer<UserRepo> =>
  Layer.succeed(
    UserRepo,
    partial<UserRepo["Service"]>({ findUserById: () => Effect.fail(new DbError({ cause })) }),
  );

const DEFAULT_JOINED_AT = new Date("2026-01-01");

const memberRowOf = (r: Membership): MemberRow => ({
  membershipId: `mbr_${r.userId}`,
  userId: r.userId,
  userName: r.userName ?? "",
  userEmail: r.userEmail ?? `${r.userId}@example.com`,
  role: r.role,
  joinedAt: r.joinedAt ?? DEFAULT_JOINED_AT,
});

const membershipRowOf = (r: Membership): MembershipRow => {
  const joinedAt = r.joinedAt ?? DEFAULT_JOINED_AT;
  return {
    id: `mbr_${r.userId}`,
    userId: r.userId,
    companyId: r.companyId,
    role: r.role,
    joinedAt,
    createdAt: joinedAt,
    updatedAt: joinedAt,
  };
};

export const membershipRepoLayer = (rows: Membership[]): Layer.Layer<MembershipRepo> =>
  Layer.succeed(
    MembershipRepo,
    partial<MembershipRepo["Service"]>({
      findCurrentCompanyMembers: (userId, companyId) =>
        Effect.succeed(
          rows.some((r) => r.userId === userId && r.companyId === companyId)
            ? rows.filter((r) => r.companyId === companyId).map(memberRowOf)
            : [],
        ),
      findMembership: (userId, companyId) => {
        const found = rows.find((r) => r.userId === userId && r.companyId === companyId);
        return Effect.succeed(found && membershipRowOf(found));
      },
      findMembersByCompanyId: (companyId) =>
        Effect.succeed(rows.filter((r) => r.companyId === companyId).map(memberRowOf)),
    }),
  );

export const membershipRepoFailing = (cause: unknown): Layer.Layer<MembershipRepo> =>
  Layer.succeed(
    MembershipRepo,
    partial<MembershipRepo["Service"]>({
      findCurrentCompanyMembers: () => Effect.fail(new DbError({ cause })),
      findMembership: () => Effect.fail(new DbError({ cause })),
      findMembersByCompanyId: () => Effect.fail(new DbError({ cause })),
    }),
  );

export const invitationRepoLayer = (rows: InvitationRow[]): Layer.Layer<InvitationRepo> =>
  Layer.succeed(
    InvitationRepo,
    partial<InvitationRepo["Service"]>({
      findInvitationByToken: (token) => Effect.succeed(rows.find((r) => r.token === token)),
    }),
  );

export const signedIn = (userId = "u1", email = "u1@example.com") => {
  const user = userRowOf(userId, { email });
  return Layer.mergeAll(
    authLayer((headers) =>
      sessionOf(userId, {
        id: `s-${userId}-${sessionCookieOf(headers)}`,
        email,
        revision: user.revision,
      }),
    ),
    userRepoLayer([user]),
  );
};

export const signedOut = () =>
  Layer.mergeAll(
    authLayer(() => null),
    userRepoLayer([]),
  );

type EventType = AuditLogEntry["eventType"];

const records = (entries: AuditLogEntry[], eventType: EventType) =>
  entries.some((entry) => entry.eventType === eventType);

export const auditFailingOn = (eventType: EventType) =>
  auditLogWith((live) => ({
    appendAuditLogs: (entries, tx) =>
      records(entries, eventType)
        ? Effect.fail(new DbError({ cause: "audit store down" }))
        : live.appendAuditLogs(entries, tx),
  }));

export const auditHeldOn = (
  eventType: EventType,
  written: Deferred.Deferred<void>,
  release: Deferred.Deferred<void>,
) =>
  auditLogWith((live) => ({
    appendAuditLogs: (entries, tx) =>
      records(entries, eventType)
        ? holdBeforeCommit(written, release)(live.appendAuditLogs(entries, tx))
        : live.appendAuditLogs(entries, tx),
  }));
