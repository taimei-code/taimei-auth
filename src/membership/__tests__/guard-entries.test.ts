import { describe, expect, test } from "bun:test";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { Role } from "@/db/repositories/membership";
import { Effect, Layer } from "effect";
import { DbError } from "../../errors";
import type { InvitationRepo, MembershipRepo } from "../../repositories";
import {
  requireInvitationAccept,
  requireInvite,
  requireRemoval,
  requireRoleChange,
  requireTransferOwnership,
} from "../guard";
import { invitationRepoLayer, membershipRepoFailing, membershipRepoLayer } from "./test-layers";
import { invitationRowOf } from "./verified-for-test";

const actor = { id: "u1", email: "u1@example.com", lastUsedCompanyId: null };
const on = { actor, companyId: "c1" };

const roleChange = (targetUserId: string, nextRole: Role) =>
  requireRoleChange({ ...on, targetUserId, nextRole });
const removal = (targetUserId: string) => requireRemoval({ ...on, targetUserId });
const transfer = (toUserId: string) => requireTransferOwnership({ ...on, toUserId });
const invite = (role: Role) => requireInvite({ ...on, body: { email: "x@x.jp", role } });

type Roles = { readonly u1?: Role; readonly t?: Role };

const outcomeOf = (
  entry: Effect.Effect<unknown, { readonly _tag: string }, MembershipRepo | InvitationRepo>,
  { u1, t }: Roles,
  invitations: InvitationRow[] = [],
) => {
  const rows = [
    ...(u1 ? [{ userId: "u1", companyId: "c1", role: u1 }] : []),
    ...(t ? [{ userId: "t", companyId: "c1", role: t }] : []),
  ];
  return Effect.runPromise(
    entry.pipe(
      Effect.match({ onFailure: (e) => e._tag, onSuccess: (grant) => grant }),
      Effect.provide(Layer.merge(membershipRepoLayer(rows), invitationRepoLayer(invitations))),
    ),
  );
};

const target = (targetRole: Role) => ({ ...on, targetUserId: "t", targetRole });
const self = (targetRole: Role) => ({ ...on, targetUserId: "u1", targetRole });

describe("操作ごとの入口の権限と判定の順", () => {
  test.each([
    [
      "role の変更は、ADMIN 未満を相手の有無を見ずに拒む",
      roleChange("t", "ADMIN"),
      { u1: "MEMBER" },
      "Forbidden",
    ],
    [
      "role の変更は、相手が居なければ NotFound",
      roleChange("t", "ADMIN"),
      { u1: "ADMIN" },
      "NotFound",
    ],
    [
      "ADMIN は OWNER の role を変えられない",
      roleChange("t", "MEMBER"),
      { u1: "ADMIN", t: "OWNER" },
      "Forbidden",
    ],
    [
      "ADMIN は相手を OWNER にできない",
      roleChange("t", "OWNER"),
      { u1: "ADMIN", t: "MEMBER" },
      "Forbidden",
    ],
    [
      "ADMIN は MEMBER を ADMIN にできる",
      roleChange("t", "ADMIN"),
      { u1: "ADMIN", t: "MEMBER" },
      { ...target("MEMBER"), nextRole: "ADMIN" },
    ],
    [
      "OWNER は OWNER を降格できる",
      roleChange("t", "MEMBER"),
      { u1: "OWNER", t: "OWNER" },
      { ...target("OWNER"), nextRole: "MEMBER" },
    ],
    ["招待は ADMIN 未満を拒む", invite("MEMBER"), { u1: "MEMBER" }, "Forbidden"],
    ["ADMIN は OWNER を招待できない", invite("OWNER"), { u1: "ADMIN" }, "Forbidden"],
    [
      "ADMIN は MEMBER を招待できる",
      invite("MEMBER"),
      { u1: "ADMIN" },
      { ...on, email: "x@x.jp", role: "MEMBER", redirectTarget: undefined },
    ],
    [
      "OWNER は OWNER を招待できる",
      invite("OWNER"),
      { u1: "OWNER" },
      { ...on, email: "x@x.jp", role: "OWNER", redirectTarget: undefined },
    ],
    ["除名は、所属の無い人を拒む", removal("t"), {}, "Forbidden"],
    ["MEMBER は他人を、相手の有無を見ずに外せない", removal("t"), { u1: "MEMBER" }, "Forbidden"],
    ["除名は、相手が居なければ NotFound", removal("t"), { u1: "ADMIN" }, "NotFound"],
    ["ADMIN は OWNER を外せない", removal("t"), { u1: "ADMIN", t: "OWNER" }, "Forbidden"],
    ["ADMIN は MEMBER を外せる", removal("t"), { u1: "ADMIN", t: "MEMBER" }, target("MEMBER")],
    ["OWNER は OWNER を外せる", removal("t"), { u1: "OWNER", t: "OWNER" }, target("OWNER")],
    ["MEMBER は自分で抜けられる", removal("u1"), { u1: "MEMBER" }, self("MEMBER")],
    [
      "自分への委譲は、権限より先に InvalidArgument",
      transfer("u1"),
      { u1: "MEMBER" },
      "InvalidArgument",
    ],
    ["委譲は、OWNER 未満を相手の有無を見ずに拒む", transfer("t"), { u1: "ADMIN" }, "Forbidden"],
    ["委譲は、相手が居なければ NotFound", transfer("t"), { u1: "OWNER" }, "NotFound"],
    [
      "OWNER である相手への委譲は AlreadyOwner",
      transfer("t"),
      { u1: "OWNER", t: "OWNER" },
      "AlreadyOwner",
    ],
    [
      "OWNER は MEMBER へ委譲できる",
      transfer("t"),
      { u1: "OWNER", t: "MEMBER" },
      { ...on, toUserId: "t" },
    ],
  ] as const)("%s", async (_, entry, roles, expected) => {
    expect(await outcomeOf(entry, roles)).toEqual(expected);
  });

  const member: Roles = { u1: "MEMBER" };
  const expired = { expiresAt: new Date(Date.now() - 60_000) };
  const valid = invitationRowOf();
  const accept = (invitation: InvitationRow, roles: Roles, email = actor.email) =>
    outcomeOf(requireInvitationAccept({ actor: { ...actor, email }, token: "tok" }), roles, [
      invitation,
    ]);

  test.each([
    ["大文字と小文字だけが違う email の招待", {}, "U1@EXAMPLE.com"],
    ["期限切れの招待", expired, actor.email],
    ["受諾済みの招待", { status: "ACCEPTED" }, actor.email],
    ["取消済みの招待", { status: "REVOKED" }, actor.email],
  ] as const)("受諾の入口は、所属している人の%sを受諾済みとして返す", async (_, over, email) => {
    const outcome = await accept(invitationRowOf(over), member, email);
    expect(outcome).toEqual({ mode: "reused", companyId: "c1" });
  });

  test.each([
    ["token の招待が無ければ NotFound", { ...valid, token: "other" }, {}, "NotFound"],
    [
      "招待先と email が違えば、所属していても EmailMismatch",
      { ...valid, email: "other@example.com" },
      member,
      "EmailMismatch",
    ],
    ["招待が期限切れで所属が無ければ ExpiredOrUsed", { ...valid, ...expired }, {}, "ExpiredOrUsed"],
    [
      "招待が有効で所属が無ければ受諾に進む",
      valid,
      {},
      { mode: "proceed", actor, invitation: valid },
    ],
  ] as const)("受諾の入口は、%s", async (_, invitation, roles, expected) => {
    expect(await accept(invitation, roles)).toEqual(expected);
  });

  test("所属の読み出しの DbError は、権限の失敗に変えずに伝える", async () => {
    const cause = new Error("db timeout");
    const failure = await Effect.runPromise(
      Effect.flip(removal("t")).pipe(Effect.provide(membershipRepoFailing(cause))),
    );
    expect(failure).toEqual(new DbError({ cause }));
  });
});
