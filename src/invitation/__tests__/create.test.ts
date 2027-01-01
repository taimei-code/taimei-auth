import { describe, expect } from "bun:test";
import type { Role } from "@/db/repositories/membership";
import { Deferred, Effect } from "effect";
import { auditPayloadsOf, auditRowsFor, drained, expectFailure } from "../../__tests__/live-runner";
import { dbSuite, post, UNREADABLE_BODY, world } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { authApiWith, signalThenWait } from "../../__tests__/test-layers";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, attemptBudgetKey } from "../../attempt-budget";
import { tryAuthApi } from "../../errors";
import { RateLimited } from "../../failures";
import { buildAppAs } from "../../handlers/__tests__/helpers";
import { auditHeldOn } from "../../membership/__tests__/test-layers";
import {
  acceptGrantForTest,
  inviteGrantForTest,
  memberForTest,
} from "../../membership/__tests__/verified-for-test";
import { InvitationRepo } from "../../repositories";
import { acceptInvitation } from "../accept";
import { createInvitation } from "../create";
import { revokeInvitation } from "../revoke";

const { it } = dbSuite("create-inv-test-");
const DAY_MS = 86_400_000;
const REDIRECT_TARGET = {
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/dashboard",
} as const;

const acceptLink = (token: string | undefined) =>
  `${process.env.AUTH_SERVICE_URL}/auth/signup/accept-invitation?invitation_token=${token}`;

const magicLinks = () => {
  const sent: { email: string; callbackURL: string }[] = [];
  const signInMagicLink = (link: { email: string; callbackURL: string }) =>
    Effect.sync(() => {
      sent.push(link);
    });
  return { sent, signInMagicLink };
};

const resendDown = new Error("resend down");
const failingMagicLink = { signInMagicLink: () => tryAuthApi(() => Promise.reject(resendDown)) };

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const email = w.db.ids.email(`${key}-invitee`);
  const links = magicLinks();
  const create = (api: Parameters<typeof authApiWith>[0] = () => links, role: Role = "ADMIN") =>
    drained(
      createInvitation(
        inviteGrantForTest({ actorUserId: w.owner.id, companyId: w.co, email, role }),
      ),
    ).pipe(Effect.provide(authApiWith(api)));
  const postInvite = (redirectTarget?: unknown) =>
    post(buildAppAs(w.owner, links), `/api/account/companies/${w.co}/invitations`, {
      email,
      role: "MEMBER",
      redirect_target: redirectTarget,
    });
  const rows = w.db.readInvitationsByEmail(w.co, email);
  const audits = auditRowsFor(w.owner.id, "invitation_sent");
  const resentAudits = auditPayloadsOf(w.owner.id, "invitation_resent");
  const rateKey = attemptBudgetKey(
    ATTEMPT_BUDGETS.invitationsPerCompanyHour,
    `${w.co}:${new Date().toISOString().slice(0, 13)}`,
  );
  const spent = () => testKvStore.get(rateKey);
  const presetRate = (value: string) => testKvStore.set(rateKey, value, 3600);
  return { ...w, email, links, create, postInvite, rows, audits, resentAudits, spent, presetRate };
});

describe("createInvitation (use-case)", () => {
  const { exceptions: captured } = recordSentry();

  it("新しい email には 24 時間有効な招待を作り、試行枠を 1 消費し、audit を残し、受諾の URL を callbackURL にした Magic Link を 1 回送る", function* () {
    const s = yield* scene("send-new");
    const startedAt = Date.now();
    const result = yield* s.create();

    const rows = yield* s.rows;
    expect(rows.map((row) => [row.id, row.status, row.role])).toEqual([
      [result.invitation.id, "PENDING", "ADMIN"],
    ]);
    const lifetime = (rows[0]?.expiresAt.getTime() ?? 0) - startedAt;
    expect(lifetime).toBeGreaterThanOrEqual(DAY_MS);
    expect(lifetime).toBeLessThan(DAY_MS + 60_000);
    expect(result.reused).toBe(false);
    expect(s.spent()).toBe("1");
    expect((yield* s.audits).map((a) => a.payload)).toEqual([
      {
        invitation_id: result.invitation.id,
        company_id: s.co,
        invited_email: s.email,
        role: "ADMIN",
        invited_by_user_id: s.owner.id,
      },
    ]);
    expect(s.links.sent).toEqual([
      { email: s.email, callbackURL: acceptLink(result.invitation.token) },
    ]);
  });

  it.each<[string, Role | undefined, boolean]>([
    ["OWNER のままなら、同じ招待を使い回す", "OWNER", true],
    ["ADMIN に降格した後は、受諾できないので新しい招待を作る", "ADMIN", false],
    ["アカウントが消えた後は、受諾できないので新しい招待を作る", undefined, false],
  ])("OWNER の招待がある email への再送は、招待した人が %s", function* ([, inviterRole, reused]) {
    const s = yield* scene("resend-owner");
    const inviter = yield* s.join("resend-inviter", inviterRole ?? "NONE");
    const existing = yield* s.invite({
      email: s.email,
      role: "OWNER",
      invitedByUserId: inviter.id,
    });
    if (inviterRole === undefined) yield* s.db.removeUser(inviter.id);

    const result = yield* s.create(undefined, "OWNER");

    expect([result.reused, result.invitation.id === existing.id]).toEqual([reused, reused]);
    expect(yield* s.rows).toHaveLength(reused ? 1 : 2);
  });

  it("招待した人が OWNER でなくなった古い招待の後ろに有効な OWNER の招待があれば、その有効な招待を使い回す", function* () {
    const s = yield* scene("resend-behind-stale");
    const demoted = yield* s.join("demoted-inviter", "ADMIN");
    const stale = yield* s.invite({
      email: s.email,
      role: "OWNER",
      invitedByUserId: demoted.id,
      createdAt: new Date(Date.now() - 60_000),
    });
    const usable = yield* s.invite({ email: s.email, role: "OWNER" });

    const result = yield* s.create(undefined, "OWNER");

    expect([result.reused, result.invitation.id]).toEqual([true, usable.id]);
    expect((yield* s.rows).map((row) => row.id).sort()).toEqual([stale.id, usable.id].sort());
  });

  it("有効な招待が 2 件ある時は、先に作った方を使い回す", function* () {
    const s = yield* scene("resend-oldest");
    const newer = yield* s.invite({ email: s.email, role: "ADMIN" });
    const older = yield* s.invite({
      email: s.email,
      role: "ADMIN",
      createdAt: new Date(Date.now() - 60_000),
    });

    const result = yield* s.create();

    expect([result.reused, result.invitation.id]).toEqual([true, older.id]);
    expect((yield* s.rows).map((row) => row.id).sort()).toEqual([older.id, newer.id].sort());
  });

  it.each<[string, boolean]>([
    ["所属を外れた後", false],
    ["アカウントが消えた後", true],
  ])("OWNER でない招待は、招待した人が%sの再送でも使い回す", function* ([, deleted]) {
    const s = yield* scene("resend-admin-left");
    const inviter = yield* s.join("left-inviter", "NONE");
    const existing = yield* s.invite({
      email: s.email,
      role: "ADMIN",
      invitedByUserId: inviter.id,
    });
    if (deleted) yield* s.db.removeUser(inviter.id);

    const result = yield* s.create();

    expect([result.reused, result.invitation.id]).toEqual([true, existing.id]);
  });

  it("未対応の招待がある email への再送は、同じ招待を返し、試行枠を 1 消費し、送り直した人と延びた期限を audit に残し、その token の Magic Link を 1 回送る", function* () {
    const s = yield* scene("send-reused");
    const inviter = yield* s.join("first-inviter", "ADMIN");
    const expiresAt = new Date(Date.now() + 60_000);
    const existing = yield* s.invite({
      email: s.email,
      role: "ADMIN",
      invitedByUserId: inviter.id,
      expiresAt,
    });
    s.presetRate("49");
    const result = yield* s.create();

    expect([result.reused, result.invitation.id]).toEqual([true, existing.id]);
    expect(s.spent()).toBe("50");
    expect(yield* s.audits).toEqual([]);
    const [extended] = yield* s.rows;
    expect(extended?.expiresAt.getTime()).toBeGreaterThan(expiresAt.getTime());
    expect(yield* s.resentAudits).toEqual([
      {
        invitation_id: existing.id,
        company_id: s.co,
        resent_by_user_id: s.owner.id,
        expires_at: extended?.expiresAt.toISOString(),
      },
    ]);
    expect(s.links.sent).toEqual([{ email: s.email, callbackURL: acceptLink(existing.token) }]);
  });

  it("role を変えて招待し直すと、前の role の招待だけを取り消して audit に残し、新しい role の招待の Magic Link を送る", function* () {
    const s = yield* scene("change-role");
    const elsewhere = yield* s.invite({ role: "OWNER", email: s.db.ids.email("other-invitee") });
    const expired = yield* s.invite({
      role: "OWNER",
      email: s.email,
      expiresAt: new Date(Date.now() - DAY_MS),
    });
    const previous = yield* s.invite({ role: "OWNER", email: s.email.toUpperCase() });

    const result = yield* s.create();

    expect([result.reused, result.invitation.role]).toEqual([false, "ADMIN"]);
    const statusOf = (token: string) =>
      InvitationRepo.use((repo) => repo.findInvitationByToken(token)).pipe(
        Effect.map((row) => row?.status),
      );
    expect([
      yield* statusOf(previous.token),
      yield* statusOf(expired.token),
      yield* statusOf(elsewhere.token),
    ]).toEqual(["REVOKED", "PENDING", "PENDING"]);
    const revoked = yield* auditRowsFor(s.owner.id, "invitation_revoked");
    expect(revoked.map(({ payload }) => payload)).toEqual<unknown>([
      { invitation_id: previous.id, company_id: s.co, revoked_by_user_id: s.owner.id },
    ]);
    expect(s.links.sent).toEqual([
      { email: s.email, callbackURL: acceptLink(result.invitation.token) },
    ]);
  });

  it("同じ email へ違う role で同時に招待しても、未対応の招待は 1 件だけになる", function* () {
    const s = yield* scene("roles-at-once");
    const roles: readonly Role[] = ["MEMBER", "ADMIN", "OWNER", "MEMBER", "ADMIN"];

    yield* Effect.forEach(roles, (role) => s.create(undefined, role), { concurrency: "unbounded" });

    expect((yield* s.rows).filter(({ status }) => status === "PENDING")).toHaveLength(1);
  });

  it("試行枠が上限なら、未対応の招待がある email への再送も RateLimited で、Magic Link を送らない", function* () {
    const s = yield* scene("resend-limited");
    yield* s.invite({ email: s.email, role: "ADMIN" });
    s.presetRate("50");

    expect((yield* Effect.flip(s.create()))._tag).toBe("RateLimited");
    expect(s.links.sent).toEqual([]);
  });

  it("同じ email への招待を同時に 5 つ送っても、未対応の招待は 1 件で、どれもその token の Magic Link を送る", function* () {
    const s = yield* scene("at-once");

    const results = yield* Effect.all(
      Array.from({ length: 5 }, () => s.create()),
      { concurrency: "unbounded" },
    );

    const rows = yield* s.rows;
    expect(rows).toHaveLength(1);
    expect(results.filter(({ reused }) => !reused)).toHaveLength(1);
    expect(new Set(results.map(({ invitation }) => invitation.id))).toEqual(new Set([rows[0]?.id]));
    expect(yield* s.audits).toHaveLength(1);
    expect(yield* s.resentAudits).toHaveLength(4);
    expect(new Set(s.links.sent.map(({ callbackURL }) => callbackURL)).size).toBe(1);
  });

  it("取消の commit 前に始めた再送は、取り消した招待を使い回さず、新しい招待を作る", function* () {
    const s = yield* scene("resend-revoking");
    const existing = yield* s.invite({ email: s.email, role: "ADMIN" });
    const revoked = yield* Deferred.make<void>();
    const resent = yield* Deferred.make<void>();

    const [, result] = yield* Effect.all(
      [
        revokeInvitation(memberForTest(s.owner.id, s.co, "ADMIN"), existing.id).pipe(
          Effect.provide(auditHeldOn("invitation_revoked", signalThenWait(revoked, resent))),
        ),
        Deferred.await(revoked).pipe(
          Effect.andThen(s.create()),
          Effect.ensuring(Deferred.succeed(resent, undefined)),
        ),
      ],
      { concurrency: "unbounded" },
    );

    expect(result.reused).toBe(false);
    expect((yield* s.rows).map(({ status }) => status).sort()).toEqual(["PENDING", "REVOKED"]);
  });

  it("受諾の commit 前に始めた再送は、受諾済みになった招待を延ばさず、新しい招待を作り、送り直しの audit を残さない", function* () {
    const s = yield* scene("resend-accepting");
    const invitee = yield* s.join("accepting-invitee", "NONE");
    const existing = yield* s.invite({ email: s.email, role: "ADMIN" });
    const pending = yield* s.db.readInvitationByToken(existing.token);
    if (!pending) return yield* Effect.die(new Error("招待を作れなかった"));
    const accepted = yield* Deferred.make<void>();
    const resent = yield* Deferred.make<void>();

    const [, result] = yield* Effect.all(
      [
        acceptInvitation(
          acceptGrantForTest({ actor: { ...invitee, email: s.email }, invitation: pending }),
        ).pipe(
          Effect.provide(auditHeldOn("invitation_accepted", signalThenWait(accepted, resent))),
        ),
        Deferred.await(accepted).pipe(
          Effect.andThen(s.create()),
          Effect.ensuring(Deferred.succeed(resent, undefined)),
        ),
      ],
      { concurrency: "unbounded" },
    );

    expect(result.reused).toBe(false);
    expect((yield* s.rows).map(({ status }) => status).sort()).toEqual(["ACCEPTED", "PENDING"]);
    expect((yield* s.db.readInvitationByToken(existing.token))?.expiresAt).toEqual(
      pending.expiresAt,
    );
    expect(yield* s.resentAudits).toEqual([]);
    expect(s.links.sent).toEqual([
      { email: s.email, callbackURL: acceptLink(result.invitation.token) },
    ]);
  });

  it("Magic Link の送信が失敗しても招待の作成は成功し、Sentry に warning と handler の tag で 1 件残す", function* () {
    const s = yield* scene("send-fail");
    const before = captured.length;
    const result = yield* s.create(() => failingMagicLink);

    expect(result.reused).toBe(false);
    expect(captured.slice(before)).toMatchObject([
      [resendDown, { level: "warning", tags: { handler: "accountInvitation" } }],
    ]);
  });

  it("試行枠の上限に達すると RateLimited になり、招待も audit も作らず、Magic Link を送らない", function* () {
    const s = yield* scene("send-limited");
    s.presetRate("50");
    expectFailure(yield* Effect.flip(s.create()), RateLimited);
    expect(yield* s.rows).toEqual([]);
    expect(yield* s.audits).toEqual([]);
    expect(s.links.sent).toEqual([]);
  });
});

describe("POST /api/account/companies/:companyId/invitations (handler)", () => {
  const extraKeys = { ...REDIRECT_TARGET, invitation_token: "forged", extra: "x" };
  const pair = Object.entries(REDIRECT_TARGET);

  it.each([
    ["戻り先の組を持つ新しい招待", { target: extraKeys, resend: false, search: pair }],
    ["戻り先の組を持つ再送", { target: extraKeys, resend: true, search: pair }],
    ["戻り先の組の無い招待", { target: undefined, resend: false, search: [] }],
  ])(
    "%s の callbackURL は、招待の token と今回の戻り先の組だけを持つ",
    function* ([, { target, resend, search }]) {
      const s = yield* scene("target");
      if (resend) yield* s.invite({ email: s.email, role: "MEMBER" });

      expect(yield* s.postInvite(target)).toMatchObject({ status: 200, body: { reused: resend } });

      const [row] = yield* s.rows;
      expect(s.links.sent.map((link) => [...new URL(link.callbackURL).searchParams])).toEqual([
        [["invitation_token", row?.token], ...search],
      ]);
    },
  );

  it.each([
    [
      "allowlist の外の redirect_url",
      { ...REDIRECT_TARGET, redirect_url: "https://evil.example.com/" },
    ],
    ["service_name だけ", { service_name: "taimei" }],
  ])("redirect_target が %s なら 400 で、招待もメールも作らない", function* ([, target]) {
    const s = yield* scene("target-rejected");
    expect(yield* s.postInvite(target)).toEqual(UNREADABLE_BODY);
    expect(yield* s.rows).toEqual([]);
    expect(s.links.sent).toEqual([]);
  });
});
