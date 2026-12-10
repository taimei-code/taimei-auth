import { Effect, Layer } from "effect";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { MemberRow, MembershipRow } from "@/db/repositories/membership";
import type { UserRow } from "@/db/repositories/user";
import { UserRepo } from "../../account/ports";
import type { Session } from "../../auth";
import { AuthApi } from "../../auth-service";
import { AuthApiError, DbError } from "../../errors";
import { InvitationRepo } from "../../invitation/ports";
import { MembershipRepo } from "../ports";
import { partial } from "../../__tests__/live-runner";
import { authApiWith } from "../../__tests__/test-layers";
import { SentryLive, type SentryService } from "../../sentry";
import { sessionCookieOf } from "../../session-cookie";

export const run = <A, E>(p: Effect.Effect<A, E, SentryService>) =>
  Effect.runPromise(Effect.flip(Effect.provide(p, SentryLive))) as Promise<
    E & { _tag: string; error?: string; status?: number }
  >;

export const runOk = <A, E>(p: Effect.Effect<A, E, SentryService>) =>
  Effect.runPromise(Effect.provide(p, SentryLive));

export type Membership = {
  userId: string;
  companyId: string;
  role: string;
  userName?: string;
  userEmail?: string;
  joinedAt?: Date;
};

export const sessionOf = (userId: string, id = `s-${userId}`): Session =>
  ({
    session: { id, userId, expiresAt: new Date("2030-01-01"), createdAt: new Date() },
    user: { id: userId, revision: 0 },
  }) as unknown as Session;

export const userOf = (id: string, email: string): UserRow =>
  ({ id, email, lastUsedCompanyId: null }) as unknown as UserRow;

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

const memberRowOf = (r: Membership): MemberRow => ({
  membershipId: `mbr_${r.userId}`,
  userId: r.userId,
  userName: r.userName ?? "",
  userEmail: r.userEmail ?? `${r.userId}@example.com`,
  role: r.role as MemberRow["role"],
  joinedAt: r.joinedAt ?? new Date("2026-01-01"),
});

export const membershipRepoLayer = (rows: Membership[]): Layer.Layer<MembershipRepo> =>
  Layer.succeed(
    MembershipRepo,
    partial<MembershipRepo["Service"]>({
      findCurrentCompanyOfUser: (userId, companyId) => {
        const found = rows.find((r) => r.userId === userId && r.companyId === companyId);
        return Effect.succeed(
          found && { companyId: found.companyId, role: found.role as MembershipRow["role"] },
        );
      },
      findCurrentCompanyMembers: (userId, companyId) =>
        Effect.succeed(
          rows.some((r) => r.userId === userId && r.companyId === companyId)
            ? rows.filter((r) => r.companyId === companyId).map(memberRowOf)
            : [],
        ),
      findMembership: (userId, companyId) =>
        Effect.succeed(
          rows.find((r) => r.userId === userId && r.companyId === companyId) as
            | MembershipRow
            | undefined,
        ),
      findMembersByCompanyId: (companyId) =>
        Effect.succeed(rows.filter((r) => r.companyId === companyId).map(memberRowOf)),
    }),
  );

export const membershipRepoFailingOnMembers = (
  cause: unknown,
  rows: Membership[] = [],
): Layer.Layer<MembershipRepo> =>
  Layer.succeed(MembershipRepo, {
    ...Effect.runSync(
      Effect.service(MembershipRepo).pipe(Effect.provide(membershipRepoLayer(rows))),
    ),
    findCurrentCompanyMembers: () => Effect.fail(new DbError({ cause })),
    findMembersByCompanyId: () => Effect.fail(new DbError({ cause })),
  });

export const membershipRepoFailing = (cause: unknown): Layer.Layer<MembershipRepo> =>
  Layer.succeed(
    MembershipRepo,
    partial<MembershipRepo["Service"]>({
      findCurrentCompanyOfUser: () => Effect.fail(new DbError({ cause })),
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

export const signedIn = (userId = "u1", email = "u1@example.com") =>
  Layer.mergeAll(
    authLayer((headers) => sessionOf(userId, `s-${userId}-${sessionCookieOf(headers)}`)),
    userRepoLayer([userOf(userId, email)]),
  );

export const signedOut = () =>
  Layer.mergeAll(
    authLayer(() => null),
    userRepoLayer([]),
  );
