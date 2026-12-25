import { expect } from "bun:test";
import { Effect } from "effect";
import type { Role } from "@/db/repositories/membership";
import { dbSuite, world } from "../../__tests__/scenario";
import { changeRole } from "../change-role";
import { auditFailingOn } from "./test-layers";
import { roleChangeGrantForTest } from "./verified-for-test";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("chrole-test-");

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const target = yield* w.join("target", "MEMBER");
  const change = (targetUserId: string, beforeRole: Role, nextRole: Role) =>
    changeRole(
      roleChangeGrantForTest({
        actorUserId: w.owner.id,
        targetUserId,
        companyId: w.co,
        beforeRole,
        nextRole,
      }),
    );
  return { ...w, target, change, audits: auditPayloadsOf(w.owner.id, "role_changed") };
});

it("role を変えると membership の role が変わり、role_changed を記帳する", function* () {
  const s = yield* scene("change");
  yield* s.change(s.target.id, "MEMBER", "ADMIN");

  expect(yield* s.roleOf(s.target)).toBe("ADMIN");
  expect(yield* s.audits).toEqual([
    {
      company_id: s.co,
      target_user_id: s.target.id,
      before_role: "MEMBER",
      after_role: "ADMIN",
      changed_by_user_id: s.owner.id,
    },
  ]);
});

it("role_changed の記帳に失敗すると、変更は失敗し、role は元のまま", function* () {
  const s = yield* scene("audit-fail");

  const change = s.change(s.target.id, "MEMBER", "ADMIN");
  yield* Effect.flip(change.pipe(Effect.provide(auditFailingOn("role_changed"))));

  expect(yield* s.roleOf(s.target)).toBe("MEMBER");
});

it("今と同じ role への変更は成功し、何も記帳しない", function* () {
  const s = yield* scene("same");
  yield* s.change(s.target.id, "MEMBER", "MEMBER");

  expect(yield* s.roleOf(s.target)).toBe("MEMBER");
  expect(yield* s.audits).toEqual([]);
});

it.each([
  ["唯一の OWNER の降格は LastOwner で", "owner", "OWNER", "LastOwner"],
  ["所属の無い相手の変更は NotFound で", "nobody", "ADMIN", "NotFound"],
] as const)("%s、role も audit も変えない", function* ([, who, beforeRole, tag]) {
  const s = yield* scene(who);
  const targetUserId = who === "owner" ? s.owner.id : `${s.owner.id}-nobody`;

  const failure = yield* Effect.flip(s.change(targetUserId, beforeRole, "MEMBER"));

  expect([failure._tag, yield* s.roleOf(s.owner), yield* s.audits]).toEqual([tag, "OWNER", []]);
});
