import { describe, expect } from "bun:test";
import { Schema } from "effect";
import {
  UNREADABLE_BODY,
  type World,
  answerOf,
  dbSuite,
  failed,
  get,
  ok,
  post,
  respond,
  world,
} from "../../__tests__/scenario";
import { bodyOf, buildAppAs, requestApp, TEST_PREFIX } from "./helpers";

const { it } = dbSuite(TEST_PREFIX);

const COMPANY = (co: string) => `/api/account/companies/${co}`;
const INVITATIONS = (co: string) => `${COMPANY(co)}/invitations`;
const MEMBERS = (co: string) => `${COMPANY(co)}/members`;
const MEMBER_PATH = (co: string, userId: string, action: "role" | "remove") =>
  `${MEMBERS(co)}/${userId}/${action}`;
const ACCEPT = "/api/account/accept-invitation";
const CURRENT = "/api/account/current-company";
const MEMBERSHIPS = "/api/account/memberships";

const anyString = expect.any(String);
const expired = () => new Date(Date.now() - 60_000);
const Listed = Schema.Struct({
  current_company_id: Schema.NullOr(Schema.String),
  memberships: Schema.Array(Schema.Struct({ company_id: Schema.String })),
});

const createdCompany = (name: string, orgCode: string) =>
  ok({
    company: {
      id: anyString,
      name,
      org_code: orgCode,
      activation_status: "ACTIVE",
      created_at: anyString,
    },
    membership: { id: anyString, role: "OWNER", company_id: anyString, joined_at: anyString },
  });

const invitationCreated = (email: string, reused: boolean) =>
  ok({
    invitation: { id: anyString, email, role: "MEMBER", expires_at: anyString },
    reused,
  });

describe("/api/account の成功の応答", () => {
  it("memberships は application/json で、先頭の所属でなくても保存した current の事業所を返す", function* () {
    const w = yield* world("mem-list");
    const second = yield* w.db.seedCompany("mem-list-second");
    yield* w.db.seedMembership(w.owner.id, second, "MEMBER", new Date("2030-01-01T00:00:00Z"));
    yield* w.db.setLastUsedCompany(w.owner.id, second);

    const response = yield* respond(buildAppAs(w.owner), { method: "GET", path: MEMBERSHIPS });

    const membership = (companyId: string, name: string, role: string) => ({
      id: anyString,
      company_id: companyId,
      company_name: `${TEST_PREFIX}co-${name}`,
      company_org_code: "PERSONAL",
      role,
      joined_at: anyString,
    });
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(yield* answerOf(response)).toEqual(
      ok({
        current_company_id: second,
        memberships: [
          membership(w.co, "mem-list", "OWNER"),
          membership(second, "mem-list-second", "MEMBER"),
        ],
      }),
    );
  });

  it("保存した current の事業所に所属していない時は、先頭の所属へ置き換えず null を返す", function* () {
    const w = yield* world("cur-member");
    yield* w.db.setLastUsedCompany(w.owner.id, yield* w.db.seedCompany("cur-stale"));
    const body = bodyOf(yield* get(buildAppAs(w.owner), MEMBERSHIPS), Listed);
    expect(body.memberships).toHaveLength(1);
    expect(body.current_company_id).toBeNull();
  });

  it("signup の事業所作成は、事業所と OWNER の所属を返す", function* () {
    const actor = yield* (yield* world("signup")).join("actor", "NONE");
    const name = `${TEST_PREFIX}signup-created`;
    expect(
      yield* post(buildAppAs(actor), "/api/account/companies", { name, org_code: "CORPORATE" }),
    ).toEqual(createdCompany(name, "CORPORATE"));
  });

  it("事業所の追加は、事業所と OWNER の所属を返す", function* () {
    const w = yield* world("add");
    const name = `${TEST_PREFIX}add-created`;
    expect(
      yield* post(buildAppAs(w.owner), "/api/account/companies/add", {
        name,
        org_code: "PERSONAL",
      }),
    ).toEqual(createdCompany(name, "PERSONAL"));
  });

  it("事業所の更新は、更新後の事業所を返す", function* () {
    const w = yield* world("upd");
    const name = `${TEST_PREFIX}upd-renamed`;
    expect(
      yield* post(buildAppAs(w.owner), COMPANY(w.co), { name, org_code: "CORPORATE" }),
    ).toEqual(
      ok({ company: { id: w.co, name, org_code: "CORPORATE", activation_status: "ACTIVE" } }),
    );
  });

  it("MEMBER にも、事業所のメンバーの一覧を返す", function* () {
    const w = yield* world("mem");
    const reader = yield* w.join("reader", "NONE");
    yield* w.db.seedMembership(reader.id, w.co, "MEMBER", new Date("2030-01-01T00:00:00Z"));
    const member = (user: typeof reader, name: string, role: string) => ({
      membership_id: anyString,
      user_id: user.id,
      user_name: `User mem-${name}`,
      user_email: user.email,
      role,
      joined_at: anyString,
    });
    expect(yield* get(buildAppAs(reader), MEMBERS(w.co))).toEqual(
      ok({ members: [member(w.owner, "owner", "OWNER"), member(reader, "reader", "MEMBER")] }),
    );
  });

  it("ADMIN には、期限内の未対応の招待だけの一覧を返す", function* () {
    const w = yield* world("invs");
    yield* w.invite({ email: `${TEST_PREFIX}expired@example.com`, expiresAt: expired() });
    const inv = yield* w.invite();
    const admin = yield* w.join("admin", "ADMIN");
    expect(yield* get(buildAppAs(admin), INVITATIONS(w.co))).toEqual(
      ok({
        invitations: [
          {
            id: inv.id,
            email: inv.email,
            role: "MEMBER",
            expires_at: anyString,
            created_at: anyString,
          },
        ],
      }),
    );
  });

  it("招待の作成は email を小文字にして作り、reused: false を返す", function* () {
    const w = yield* world("inv-create");
    expect(
      yield* post(buildAppAs(w.owner), INVITATIONS(w.co), {
        email: `${TEST_PREFIX}Mixed-Case@Example.com`,
        role: "MEMBER",
      }),
    ).toEqual(invitationCreated(`${TEST_PREFIX}mixed-case@example.com`, false));
  });

  it("未対応の招待がある email の招待の作成は reused: true を返す", function* () {
    const w = yield* world("inv-reuse");
    const { email } = yield* w.invite();
    expect(yield* post(buildAppAs(w.owner), INVITATIONS(w.co), { email, role: "MEMBER" })).toEqual(
      invitationCreated(email, true),
    );
  });

  it("ADMIN が招待を取り消すと ok を返し、招待は REVOKED になる", function* () {
    const w = yield* world("rev");
    const inv = yield* w.invite();
    const admin = yield* w.join("admin", "ADMIN");
    expect(yield* post(buildAppAs(admin), `${INVITATIONS(w.co)}/${inv.id}/revoke`)).toEqual(
      ok({ ok: true }),
    );
    expect((yield* w.db.readInvitation(inv.id))?.status).toBe("REVOKED");
  });

  it("招待の受諾は、参加した事業所を返す", function* () {
    const w = yield* world("acc");
    const invitee = yield* w.join("invitee", "NONE");
    const inv = yield* w.invite({ email: invitee.email, role: "OWNER" });
    expect(yield* post(buildAppAs(invitee), ACCEPT, { invitation_token: inv.token })).toEqual(
      ok({ ok: true, company_id: w.co }),
    );
  });

  it("所属済みの人の受諾は、期限切れの招待でも reused: true を返す", function* () {
    const w = yield* world("acc-reused");
    const invitee = yield* w.join("invitee", "MEMBER");
    const inv = yield* w.invite({ email: invitee.email, expiresAt: expired() });
    expect(yield* post(buildAppAs(invitee), ACCEPT, { invitation_token: inv.token })).toEqual(
      ok({ ok: true, company_id: w.co, reused: true }),
    );
  });

  it("role の変更は ok を返し、対象の role が変わる", function* () {
    const w = yield* world("role");
    const target = yield* w.join("target", "MEMBER");
    expect(
      yield* post(buildAppAs(w.owner), MEMBER_PATH(w.co, target.id, "role"), { role: "ADMIN" }),
    ).toEqual(ok({ ok: true }));
    expect(yield* w.roleOf(target)).toBe("ADMIN");
  });

  it("最後の所属からの自分の離脱は、account_deleted: true を返す", function* () {
    const w = yield* world("rm");
    const other = yield* w.join("other", "OWNER");
    expect(yield* post(buildAppAs(other), MEMBER_PATH(w.co, other.id, "remove"))).toEqual(
      ok({ ok: true, account_deleted: true }),
    );
  });

  it("OWNER の委譲は ok を返し、委譲先が OWNER、委譲元が ADMIN になる", function* () {
    const w = yield* world("xfer");
    const target = yield* w.join("target", "MEMBER");
    expect(
      yield* post(buildAppAs(w.owner), `${COMPANY(w.co)}/transfer-ownership`, {
        to_user_id: target.id,
      }),
    ).toEqual(ok({ ok: true }));
    expect(yield* w.roleOf(target)).toBe("OWNER");
    expect(yield* w.roleOf(w.owner)).toBe("ADMIN");
  });

  it("事業所の削除は account_deleted を返して事業所を DELETED にし、同じ人の再送は 403 になる", function* () {
    const w = yield* world("del-ok");
    yield* w.db.seedMembership(w.owner.id, yield* w.db.seedCompany("del-ok-other"), "OWNER");
    const app = buildAppAs(w.owner);
    expect(yield* post(app, `${COMPANY(w.co)}/delete`)).toEqual(
      ok({ ok: true, account_deleted: false }),
    );
    expect((yield* w.db.readCompany(w.co))?.activationStatus).toBe("DELETED");
    expect(yield* post(app, `${COMPANY(w.co)}/delete`)).toEqual(failed(403, "Forbidden"));
  });

  it("所属の無い利用者の退会は、Content-Type の無い same-origin の POST でも user を消す", function* () {
    const w = yield* world("leave");
    const actor = yield* w.join("actor", "NONE");
    const response = yield* requestApp(buildAppAs(actor), "/api/account/delete", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(yield* answerOf(response)).toEqual(ok({ ok: true }));
    expect(yield* w.db.readUser(actor.id)).toBeUndefined();
  });
});

describe("/api/account の拒否", () => {
  const invalid: ReadonlyArray<readonly [string, (w: World) => string, unknown]> = [
    ["signup の空の name", () => "/api/account/companies", { name: "", org_code: "CORPORATE" }],
    ["追加の空の name", () => "/api/account/companies/add", { name: "", org_code: "CORPORATE" }],
    ["更新の空の name", (w) => COMPANY(w.co), { name: "" }],
    [
      "小文字にすると ASCII になる文字 (U+212A) を含む招待の email",
      (w) => INVITATIONS(w.co),
      { email: "\u212Aate@example.com", role: "MEMBER" },
    ],
    ["空の role", (w) => MEMBER_PATH(w.co, "u_x", "role"), { role: "" }],
    ["token の無い受諾", () => ACCEPT, {}],
    ["company_id の無い current-company", () => CURRENT, {}],
  ];

  it.each(invalid)("%s は body の無い 400 になる", function* ([, path, body]) {
    const w = yield* world("invalid");
    expect(yield* post(buildAppAs(w.owner), path(w), body)).toEqual(UNREADABLE_BODY);
  });

  it("ADMIN の事業所の削除は 403 で、事業所も所属も変えない", function* () {
    const w = yield* world("del-fb");
    const admin = yield* w.join("admin", "ADMIN");
    expect(yield* post(buildAppAs(admin), `${COMPANY(w.co)}/delete`)).toEqual(
      failed(403, "Forbidden"),
    );
    expect((yield* w.db.readCompany(w.co))?.activationStatus).toBe("ACTIVE");
    expect(yield* w.db.countMemberships(w.co)).toBe(2);
  });

  it("非メンバーの事業所の削除は、記録の無い事業所・削除済み・ACTIVE のどれも同じ 403 になる", function* () {
    const w = yield* world("del-nm");
    const actor = yield* w.join("actor", "NONE");
    const deleted = yield* w.db.seedCompany("del-nm-deleted");
    yield* w.db.markCompanyDeleted(deleted);
    const app = buildAppAs(actor);
    for (const co of ["cmp_does_not_exist", deleted, w.co]) {
      expect(yield* post(app, `${COMPANY(co)}/delete`)).toEqual(failed(403, "Forbidden"));
    }
    expect((yield* w.db.readCompany(w.co))?.activationStatus).toBe("ACTIVE");
  });
});
