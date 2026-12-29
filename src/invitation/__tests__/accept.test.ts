import { afterEach, describe, expect, type Mock, setSystemTime, spyOn } from "bun:test";
import { Deferred, Effect, Exit } from "effect";
import { auditPayloadsOf, expectFailure, withSpy } from "../../__tests__/live-runner";
import { dbSuite, world, type World } from "../../__tests__/scenario";
import { auditLogWith, membershipRepoWith, signalThenWait } from "../../__tests__/test-layers";
import { DbError } from "../../errors";
import type { Role } from "@/db/repositories/membership";
import {
  acceptGrantForTest,
  memberForTest,
  removalGrantForTest,
} from "../../membership/__tests__/verified-for-test";
import { removeMember } from "../../membership/remove";
import { acceptInvitation } from "../accept";
import { ExpiredOrUsed } from "../errors";
import { pendingInvitationsOf } from "../pending-invitations";
import { revokeInvitation } from "../revoke";

const { it } = dbSuite("acc-test-");
const REJECTED = "invitation_accept_rejected";

const withWarnSpy = <A, E, R>(use: (warn: Mock<typeof console.warn>) => Effect.Effect<A, E, R>) =>
  withSpy(() => spyOn(console, "warn").mockImplementation(() => {}), use);

const scene = Effect.fnUntraced(function* (key: string, over: Parameters<World["invite"]>[0] = {}) {
  const w = yield* world(key);
  const invitee = yield* w.join("invitee", "NONE");
  const inv = yield* w.invite({ email: invitee.email, ...over });
  const row = yield* w.db.readInvitationByToken(inv.token);
  if (!row) throw new Error("seed failed");
  const accept = acceptInvitation(acceptGrantForTest({ actor: invitee, invitation: row }));
  const status = Effect.map(w.db.readInvitationByToken(inv.token), (found) => found?.status);
  const audits = (eventType: string) => auditPayloadsOf(invitee.id, eventType);
  const rejection = (role: string) => ({
    invitation_id: inv.id,
    company_id: w.co,
    invited_by_user_id: w.owner.id,
    attempted_role: role,
  });
  return { ...w, invitee, inv, accept, status, audits, rejection };
});

describe("acceptInvitation", () => {
  afterEach(() => setSystemTime());

  it("OWNER のままの招待者の OWNER 招待を受諾すると、所属と current の事業所ができて accepted の audit を残し、warning も reject の audit も残さない", function* () {
    const s = yield* scene("owner-invite", { role: "OWNER" });

    yield* withWarnSpy((warn) =>
      Effect.gen(function* () {
        expect(yield* s.accept).toEqual({ companyId: s.co });
        expect(warn).not.toHaveBeenCalled();
      }),
    );

    expect(yield* s.roleOf(s.invitee)).toBe("OWNER");
    expect(yield* s.status).toBe("ACCEPTED");
    expect((yield* s.db.readUser(s.invitee.id))?.lastUsedCompanyId).toBe(s.co);
    expect(yield* s.audits("invitation_accepted")).toEqual([
      {
        invitation_id: s.inv.id,
        company_id: s.co,
        accepted_by_user_id: s.invitee.id,
        role: "OWNER",
      },
    ]);
    expect(yield* s.audits(REJECTED)).toEqual([]);
  });

  it.each([
    [
      "ADMIN に降格した",
      {
        leave: (s: World) => s.db.setMembershipRole(s.owner.id, s.co, "ADMIN"),
        inviter: { _tag: "Demoted", role: "ADMIN" },
      },
    ],
    [
      "退会して所属が無い",
      {
        leave: (s: World) => s.db.removeMembership(s.owner.id, s.co),
        inviter: { _tag: "Missing" },
      },
    ],
  ])(
    "招待者が%s OWNER 招待は ExpiredOrUsed になり、招待も所属も変えず、PII を含まない warning と reject の audit を残す",
    function* ([, { leave, inviter }]) {
      const s = yield* scene("inviter-gone", { role: "OWNER" });
      yield* leave(s);

      const warned = yield* withWarnSpy((warn) =>
        Effect.gen(function* () {
          expectFailure(yield* Effect.flip(s.accept), ExpiredOrUsed);
          return warn.mock.calls.map(([event, detail]): unknown[] => [
            event,
            JSON.parse(String(detail)),
          ]);
        }),
      );

      const payload = { ...s.rejection("OWNER"), inviter, reason: "inviter_not_owner_or_missing" };
      expect(yield* s.audits(REJECTED)).toEqual([payload]);
      expect(warned).toEqual([[REJECTED, { actor_user_id: s.invitee.id, ...payload }]]);
      expect(yield* s.status).toBe("PENDING");
      expect(yield* s.roleOf(s.invitee)).toBeUndefined();
      expect((yield* s.db.readUser(s.invitee.id))?.lastUsedCompanyId).toBeNull();
    },
  );

  const at = Date.now() + 3_600_000;

  it.each([
    [
      "受諾済みの招待",
      {
        over: { status: "ACCEPTED" as const },
        status: "ACCEPTED",
        now: undefined,
        reason: "double_accept",
      },
    ],
    [
      "取消済みの招待",
      {
        over: { status: "REVOKED" as const },
        status: "REVOKED",
        now: undefined,
        reason: "revoked",
      },
    ],
    [
      "guard を通った後に期限が過ぎた招待",
      {
        over: { expiresAt: new Date(Date.now() - 60_000) },
        status: "PENDING",
        now: undefined,
        reason: "expired",
      },
    ],
    [
      "期限がちょうど今の招待",
      { over: { expiresAt: new Date(at) }, now: at, status: "PENDING", reason: "expired" },
    ],
  ])(
    "%sの受諾は ExpiredOrUsed になり、招待も所属も変えず、実際の状態を理由にした audit を残す",
    function* ([, { over, now, status, reason }]) {
      const s = yield* scene("unacceptable", over);
      if (now !== undefined) setSystemTime(now);

      expectFailure(yield* withWarnSpy(() => Effect.flip(s.accept)), ExpiredOrUsed);

      expect(yield* s.status).toBe(status);
      expect(yield* s.roleOf(s.invitee)).toBeUndefined();
      expect(yield* s.audits(REJECTED)).toEqual([
        { ...s.rejection("MEMBER"), inviter: null, reason },
      ]);
      expect(yield* s.audits("invitation_accepted")).toEqual([]);
    },
  );

  it.each([
    [
      "招待者が退会済みの MEMBER の招待",
      { expiresAt: new Date(at), inviterLeaves: true, now: undefined },
    ],
    ["期限の 1 ミリ秒前の招待", { expiresAt: new Date(at), inviterLeaves: false, now: at - 1 }],
  ])("%sは受諾でき、所属ができて受諾済みになる", function* ([, { expiresAt, inviterLeaves, now }]) {
    const s = yield* scene("acceptable", { expiresAt });
    if (inviterLeaves) yield* s.db.removeMembership(s.owner.id, s.co);
    if (now !== undefined) setSystemTime(now);

    expect(yield* s.accept).toEqual({ companyId: s.co });

    expect(yield* s.roleOf(s.invitee)).toBe("MEMBER");
    expect(yield* s.status).toBe("ACCEPTED");
  });

  const afterInviterLeft = Effect.fnUntraced(function* (role: Role) {
    const w = yield* world(`inviter-left-${role}`);
    const inviter = yield* w.join("inviter", "OWNER");
    const invitee = yield* w.join("invitee", "NONE");
    const { token } = yield* w.invite({ email: invitee.email, role, invitedByUserId: inviter.id });
    yield* removeMember(
      removalGrantForTest({
        actorUserId: w.owner.id,
        targetUserId: inviter.id,
        companyId: w.co,
        targetRole: "OWNER",
      }),
    );
    expect(yield* w.db.readUser(inviter.id)).toBeUndefined();
    const invitation = yield* w.db.readInvitationByToken(token);
    if (!invitation) throw new Error("招待が消えた");
    return {
      ...w,
      invitee,
      invitation,
      accept: acceptInvitation(acceptGrantForTest({ actor: invitee, invitation })),
    };
  });

  it.each([["MEMBER"], ["ADMIN"]] as const)(
    "%s の招待は、招待した人のアカウントが消えた後でも、期限内なら受諾できる",
    function* ([role]) {
      const s = yield* afterInviterLeft(role);

      expect(yield* s.accept).toEqual({ companyId: s.co });
      expect(yield* s.roleOf(s.invitee)).toBe(role);
    },
  );

  it("OWNER の招待は、招待した人のアカウントが消えると受諾できず、未対応の一覧に残って取り消せる", function* () {
    const s = yield* afterInviterLeft("OWNER");

    const rejected = yield* withWarnSpy(() => Effect.flip(s.accept));

    expectFailure(rejected, ExpiredOrUsed);
    expect(yield* auditPayloadsOf(s.invitee.id, REJECTED)).toMatchObject([
      { invited_by_user_id: null, inviter: { _tag: "Missing" } },
    ]);
    const admin = memberForTest(s.owner.id, s.co, "ADMIN");
    expect((yield* pendingInvitationsOf(admin)).map(({ id }) => id)).toEqual([s.invitation.id]);
    yield* revokeInvitation(admin, s.invitation.id);
    expect(yield* pendingInvitationsOf(admin)).toEqual([]);
  });

  it("拒否の audit の書き込みが失敗しても、結果は ExpiredOrUsed のままで、warning は出る", function* () {
    const s = yield* scene("audit-down", { status: "REVOKED" });
    const failingAudit = auditLogWith(() => ({
      appendAuditLog: () => Effect.fail(new DbError({ cause: "audit store down" })),
    }));

    yield* withWarnSpy((warn) =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(s.accept.pipe(Effect.provide(failingAudit)));
        expectFailure(failure, ExpiredOrUsed);
        expect(warn.mock.calls.map(([event]): unknown => event)).toEqual([REJECTED]);
      }),
    );
    expect(yield* s.audits(REJECTED)).toEqual([]);
  });

  it("所属が既にある user が use-case に渡ると失敗し、招待は未対応のまま残る (所属済みを 200 にするのは guard)", function* () {
    const s = yield* scene("already-member");
    yield* s.db.seedMembership(s.invitee.id, s.co, "MEMBER");

    expect(Exit.isFailure(yield* Effect.exit(s.accept))).toBe(true);

    expect(yield* s.status).toBe("PENDING");
    expect(yield* s.audits("invitation_accepted")).toEqual([]);
  });

  it("guard を通った後に取り消された招待の受諾は ExpiredOrUsed になり、revoked の audit を残す", function* () {
    const s = yield* scene("revoked-after-guard");
    yield* revokeInvitation(memberForTest(s.owner.id, s.co, "ADMIN"), s.inv.id);

    expectFailure(yield* withWarnSpy(() => Effect.flip(s.accept)), ExpiredOrUsed);

    expect(yield* s.audits(REJECTED)).toEqual([
      { ...s.rejection("MEMBER"), inviter: null, reason: "revoked" },
    ]);
  });

  it("同じ招待を同時に 2 回受諾すると、片方だけが成功し、もう片方は ExpiredOrUsed で double_accept の audit を残す", function* () {
    const s = yield* scene("concurrent");

    const exits = yield* withWarnSpy(() =>
      Effect.all([Effect.exit(s.accept), Effect.exit(s.accept)], { concurrency: "unbounded" }),
    );

    const failed = exits.filter(Exit.isFailure);
    expect(failed.length).toBe(1);
    expectFailure(yield* Effect.flip(failed[0] ?? Exit.void), ExpiredOrUsed);
    expect((yield* s.db.readMemberships(s.invitee.id)).length).toBe(1);
    expect(yield* s.audits(REJECTED)).toEqual([
      { ...s.rejection("MEMBER"), inviter: null, reason: "double_accept" },
    ]);
  });

  it("受諾が招待者を確かめた後に始めた招待者の降格は、受諾の commit の後に commit する", function* () {
    const s = yield* scene("demotion-race", { role: "OWNER" });
    const checked = yield* Deferred.make<void>();
    const demoted = yield* Deferred.make<void>();
    const holdAfterCheck = membershipRepoWith((live) => ({
      lockMembershipForShare: (...args) =>
        live.lockMembershipForShare(...args).pipe(signalThenWait(checked, demoted)),
    }));
    const demotion = Deferred.await(checked).pipe(
      Effect.andThen(s.db.setMembershipRole(s.owner.id, s.co, "ADMIN")),
      Effect.andThen(s.roleOf(s.invitee)),
      Effect.tap(() => Deferred.succeed(demoted, undefined)),
    );

    const [, inviteeRoleAtDemotion] = yield* Effect.all(
      [s.accept.pipe(Effect.provide(holdAfterCheck)), demotion],
      { concurrency: "unbounded" },
    );

    expect(inviteeRoleAtDemotion).toBe("OWNER");
  });
});
