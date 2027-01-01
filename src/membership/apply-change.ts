import { Effect } from "effect";
import type { LockedCompany } from "@/db/repositories/company";
import type { MembershipRow, Role } from "@/db/repositories/membership";
import type { DbTx } from "@/db/transaction";
import type { DbError } from "../errors";
import { LastOwner } from "./errors";
import { Forbidden, orNotFound } from "../failures";
import { becomeCurrentOnJoin, reassignCurrentAfterLeaving } from "./current-company";
import {
  type OwnershipTransferGrant,
  type RemovalGrant,
  requireRemoval,
  requireRoleChange,
  requireTransferOwnership,
  type RoleChangeGrant,
} from "./guard";
import { CompanyRepo, MembershipRepo } from "../repositories";

type Write = (
  repo: MembershipRepo["Service"],
  locked: LockedCompany,
) => Effect.Effect<MembershipRow | undefined, DbError>;

const keepingAnOwner = Effect.fnUntraced(function* <
  Grant extends { readonly companyId: string },
  Rechecked,
  E,
  R,
>(
  tx: DbTx,
  grant: Grant,
  recheckedBy: (grant: Grant, locked: LockedCompany) => Effect.Effect<Rechecked, E, R>,
  ...writes: readonly [Write, ...Write[]]
) {
  const repo = yield* MembershipRepo;
  const locked = yield* CompanyRepo.use((companies) =>
    companies.lockCompanyById(tx, grant.companyId),
  );
  if (!locked) return yield* new Forbidden();
  const rechecked = yield* recheckedBy(grant, locked);
  yield* Effect.forEach(writes, (write) => write(repo, locked).pipe(orNotFound), { discard: true });
  if ((yield* repo.countOwnerMemberships(locked)) < 1) return yield* new LastOwner();
  return rechecked;
});

export const applyRoleChange = (tx: DbTx, grant: RoleChangeGrant) =>
  keepingAnOwner(tx, grant, requireRoleChange, (repo, locked) =>
    repo.updateMembershipRole(locked, grant.targetUserId, grant.nextRole),
  ).pipe(Effect.map(({ targetRole }) => ({ beforeRole: targetRole })));

export const applyJoin = (
  tx: DbTx,
  row: { id: string; userId: string; companyId: string; role: Role },
) =>
  MembershipRepo.use((repo) =>
    repo
      .lockMembershipChangesOfUser(tx, row.userId)
      .pipe(Effect.andThen(repo.insertMembership(tx, row))),
  ).pipe(Effect.tap(() => becomeCurrentOnJoin(tx, row.userId, row.companyId)));

export const applyRemoval = (tx: DbTx, grant: RemovalGrant) =>
  keepingAnOwner(tx, grant, requireRemoval, (repo, locked) =>
    repo.deleteMembership(locked, grant.targetUserId),
  ).pipe(
    Effect.map(({ targetRole }) => ({ removedRole: targetRole })),
    Effect.tap(() => reassignCurrentAfterLeaving(tx, grant.companyId, [grant.targetUserId])),
  );

export const applyCompanyRemoval = (locked: LockedCompany) =>
  MembershipRepo.use((repo) => repo.removeMembershipsOfCompany(locked)).pipe(
    Effect.tap((removed) =>
      reassignCurrentAfterLeaving(
        locked.tx,
        locked.row.id,
        removed.map((m) => m.userId),
      ),
    ),
  );

export const applyTransfer = (tx: DbTx, grant: OwnershipTransferGrant) =>
  keepingAnOwner(
    tx,
    grant,
    requireTransferOwnership,
    (repo, locked) => repo.updateMembershipRole(locked, grant.toUserId, "OWNER"),
    (repo, locked) => repo.updateMembershipRole(locked, grant.actor.id, "ADMIN"),
  );
