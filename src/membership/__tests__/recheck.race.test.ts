import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { auditPayloadsOf } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { ownerIdsOf } from "../../__tests__/test-db";
import { companyRepoWith, waitBefore } from "../../__tests__/test-layers";
import { changeRole } from "../change-role";
import { requireRemoval, requireRoleChange, requireTransferOwnership } from "../guard";
import type { Role } from "../policy";
import { removeMember } from "../remove";
import { transferOwnership } from "../transfer-ownership";

const { it } = dbSuite("recheck-test-");

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const admin = yield* w.join("admin", "ADMIN");
  const rising = yield* w.join("rising", "MEMBER");
  const actor = ({ id, email }: { id: string; email: string }) => ({
    id,
    email,
    lastUsedCompanyId: null,
  });
  const whileWaitingForLock = Effect.fnUntraced(function* <A, E, R>(
    operation: Effect.Effect<A, E, R>,
    changed: { readonly user: { readonly id: string }; readonly role: Role },
  ) {
    const checked = yield* Deferred.make<void>();
    const committed = yield* Deferred.make<void>();
    const held = companyRepoWith((live) => ({
      lockCompanyById: (...args) =>
        live.lockCompanyById(...args).pipe(waitBefore(checked, committed)),
    }));
    const changing = Deferred.await(checked).pipe(
      Effect.andThen(w.db.setMembershipRole(changed.user.id, w.co, changed.role)),
      Effect.ensuring(Deferred.succeed(committed, undefined)),
    );
    const [exit] = yield* Effect.all(
      [operation.pipe(Effect.provide(held), Effect.exit), changing],
      { concurrency: "unbounded" },
    );
    return exit;
  });
  return { ...w, admin, rising, actor, whileWaitingForLock };
});

it("ADMIN が権限を確かめた後に相手が OWNER になったら、ADMIN の役割の変更は Forbidden で、OWNER のまま残る", function* () {
  const s = yield* scene("change");
  const operation = requireRoleChange({
    actor: s.actor(s.admin),
    companyId: s.co,
    targetUserId: s.rising.id,
    nextRole: "ADMIN",
  }).pipe(Effect.andThen(changeRole));

  const exit = yield* s.whileWaitingForLock(operation, { user: s.rising, role: "OWNER" });

  expect((yield* Effect.flip(exit))._tag).toBe("Forbidden");
  expect(yield* s.roleOf(s.rising)).toBe("OWNER");
});

it("ADMIN が権限を確かめた後に相手が OWNER になったら、ADMIN の除名は Forbidden で、OWNER のまま残る", function* () {
  const s = yield* scene("remove");
  const operation = requireRemoval({
    actor: s.actor(s.admin),
    companyId: s.co,
    targetUserId: s.rising.id,
  }).pipe(Effect.andThen(removeMember));

  const exit = yield* s.whileWaitingForLock(operation, { user: s.rising, role: "OWNER" });

  expect((yield* Effect.flip(exit))._tag).toBe("Forbidden");
  expect(yield* s.roleOf(s.rising)).toBe("OWNER");
});

it("権限を確かめた後に本人が MEMBER へ下げられたら、委譲は Forbidden で、本人も相手も役割は変わらない", function* () {
  const s = yield* scene("transfer");
  const second = yield* s.join("second", "OWNER");
  const operation = requireTransferOwnership({
    actor: s.actor(second),
    companyId: s.co,
    toUserId: s.rising.id,
  }).pipe(Effect.andThen(transferOwnership));

  const exit = yield* s.whileWaitingForLock(operation, { user: second, role: "MEMBER" });

  expect((yield* Effect.flip(exit))._tag).toBe("Forbidden");
  expect([yield* s.roleOf(second), yield* s.roleOf(s.rising)]).toEqual(["MEMBER", "MEMBER"]);
  expect(yield* ownerIdsOf(s.co)).toEqual([s.owner.id]);
});

it("OWNER が権限を確かめた後に相手の役割が変わったら、役割の変更の記録は、書き込む直前の役割を変更前に残す", function* () {
  const s = yield* scene("before-change");
  const operation = requireRoleChange({
    actor: s.actor(s.owner),
    companyId: s.co,
    targetUserId: s.rising.id,
    nextRole: "OWNER",
  }).pipe(Effect.andThen(changeRole));

  yield* s.whileWaitingForLock(operation, { user: s.rising, role: "ADMIN" });

  expect(yield* auditPayloadsOf(s.owner.id, "role_changed")).toMatchObject([
    { before_role: "ADMIN", after_role: "OWNER" },
  ]);
});

it("OWNER が権限を確かめた後に相手の役割が変わったら、除名の記録は、書き込む直前の役割を残す", function* () {
  const s = yield* scene("before-removal");
  const operation = requireRemoval({
    actor: s.actor(s.owner),
    companyId: s.co,
    targetUserId: s.rising.id,
  }).pipe(Effect.andThen(removeMember));

  yield* s.whileWaitingForLock(operation, { user: s.rising, role: "ADMIN" });

  expect(yield* auditPayloadsOf(s.owner.id, "membership_removed")).toMatchObject([
    { role_at_removal: "ADMIN" },
  ]);
});
