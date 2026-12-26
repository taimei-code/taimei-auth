import { Effect } from "effect";
import type { MembershipRow, Role } from "@/db/repositories/membership";
import type { DbTx } from "@/db/transaction";
import type { DbError } from "../errors";
import { LastOwner } from "./errors";
import { orNotFound } from "../failures";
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
  tx: DbTx,
) => Effect.Effect<MembershipRow | undefined, DbError>;

const keepingAnOwner = Effect.fnUntraced(function* <
  Grant extends { readonly companyId: string },
  Rechecked,
  E,
  R,
>(
  tx: DbTx,
  grant: Grant,
  recheckedBy: (grant: Grant, tx: DbTx) => Effect.Effect<Rechecked, E, R>,
  ...writes: readonly [Write, ...Write[]]
) {
  const { companyId } = grant;
  const repo = yield* MembershipRepo;
  yield* CompanyRepo.use((companies) => companies.lockCompanyById(tx, companyId));
  const rechecked = yield* recheckedBy(grant, tx);
  yield* Effect.forEach(writes, (write) => write(repo, tx).pipe(orNotFound), { discard: true });
  if ((yield* repo.countOwnerMemberships(tx, companyId)) < 1) return yield* new LastOwner();
  return rechecked;
});

export const applyRoleChange = (tx: DbTx, grant: RoleChangeGrant) =>
  keepingAnOwner(tx, grant, requireRoleChange, (repo, t) =>
    repo.updateMembershipRole(grant.targetUserId, grant.companyId, grant.nextRole, t),
  ).pipe(Effect.map(({ targetRole }) => ({ beforeRole: targetRole })));

export const applyJoin = (
  tx: DbTx,
  row: { id: string; userId: string; companyId: string; role: Role },
) =>
  MembershipRepo.use((repo) =>
    repo
      .lockMembershipChangesOfUser(tx, row.userId)
      .pipe(Effect.andThen(repo.insertMembership(row, tx))),
  ).pipe(Effect.tap(() => becomeCurrentOnJoin(tx, row.userId, row.companyId)));

export const applyRemoval = (tx: DbTx, grant: RemovalGrant) =>
  keepingAnOwner(tx, grant, requireRemoval, (repo, t) =>
    repo.deleteMembership(grant.targetUserId, grant.companyId, t),
  ).pipe(
    Effect.map(({ targetRole }) => ({ removedRole: targetRole })),
    Effect.tap(() => reassignCurrentAfterLeaving(tx, grant.companyId, [grant.targetUserId])),
  );

export const applyCompanyRemoval = (tx: DbTx, companyId: string) =>
  MembershipRepo.use((repo) => repo.removeMembershipsOfCompany(companyId, tx)).pipe(
    Effect.tap((removed) =>
      reassignCurrentAfterLeaving(
        tx,
        companyId,
        removed.map((m) => m.userId),
      ),
    ),
  );

export const applyTransfer = (tx: DbTx, grant: OwnershipTransferGrant) =>
  keepingAnOwner(
    tx,
    grant,
    requireTransferOwnership,
    (repo, t) => repo.updateMembershipRole(grant.toUserId, grant.companyId, "OWNER", t),
    (repo, t) => repo.updateMembershipRole(grant.actor.id, grant.companyId, "ADMIN", t),
  );
