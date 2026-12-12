import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import type { Hono } from "hono";
import { dbTest } from "../../__tests__/live-runner";
import { tryAuthApi } from "../../errors";
import { JSON_HEADERS } from "../client-facing-error";
import { TestDb } from "../../__tests__/test-db";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, attemptBudgetKey } from "../../attempt-budget";
import {
  bodyOf,
  buildTestApp,
  decodeNormalizedResponse,
  normalizeResponse,
  requestApp,
  TEST_PREFIX,
  type NormalizedResponse,
} from "./helpers";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "expected");
const { run, cleanup } = dbTest(TEST_PREFIX);

function loadOrCapture(name: string, actual: NormalizedResponse): NormalizedResponse {
  if (!existsSync(FIXTURE_DIR)) mkdirSync(FIXTURE_DIR, { recursive: true });
  const path = join(FIXTURE_DIR, `${name}.json`);
  if (!existsSync(path)) {
    writeFileSync(path, `${JSON.stringify(actual, null, 2)}\n`);
    return actual;
  }
  return decodeNormalizedResponse(JSON.parse(readFileSync(path, "utf8")));
}

function normalizeIds(input: unknown, replacements: Record<string, string>): unknown {
  const json = JSON.stringify(input);
  let out = json;
  for (const [original, placeholder] of Object.entries(replacements)) {
    out = out.split(JSON.stringify(original).slice(1, -1)).join(placeholder);
  }
  return JSON.parse(out) as unknown;
}

function normalizeTimestamps(input: unknown): unknown {
  const json = JSON.stringify(input);
  const out = json.replace(/"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"/g, '"__TIMESTAMP__"');
  return JSON.parse(out) as unknown;
}

const CompanyWithMembership = Schema.Struct({
  company: Schema.Struct({ id: Schema.String }),
  membership: Schema.Struct({ id: Schema.String }),
});
const MembersBody = Schema.Struct({
  members: Schema.Array(Schema.Struct({ membership_id: Schema.String, user_id: Schema.String })),
});
const InvitationBody = Schema.Struct({
  invitation: Schema.Struct({ id: Schema.String, email: Schema.String }),
});
const InvitationIdsBody = Schema.Struct({
  invitations: Schema.Array(Schema.Struct({ id: Schema.String })),
});

const invoke = (
  app: Hono,
  method: string,
  path: string,
  body?: unknown,
): Effect.Effect<NormalizedResponse> => {
  const init: RequestInit = { method, headers: JSON_HEADERS };
  if (body !== undefined) init.body = JSON.stringify(body);
  return requestApp(app, `http://localhost${path}`, init).pipe(
    Effect.flatMap((res) => Effect.promise(() => normalizeResponse(res))),
  );
};

function assertMatchesFixture(
  actual: NormalizedResponse,
  name: string,
  idReplacements: Record<string, string> = {},
): void {
  const stable = decodeNormalizedResponse(
    normalizeTimestamps(normalizeIds(actual, idReplacements)),
  );
  const expected = loadOrCapture(name, stable);
  expect(stable).toEqual(expected);
}

describe("account routes migration snapshot", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  describe("成功時の body は移行した 12 route すべてで変更前の fixture と JSON で一致する", () => {
    test("GET /api/account/memberships (active membership 1 件)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("mem-list-owner");
          const co = yield* db.seedCompany("mem-list");
          const memId = yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.setLastUsedCompany(owner.id, co);

          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "GET", "/api/account/memberships");
          assertMatchesFixture(actual, "success-memberships", {
            [co]: "__COMPANY_ID__",
            [memId]: "__MEMBERSHIP_ID__",
          });
        }),
      ));

    test("POST /api/account/companies (signup 成功)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("signup-ok");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/companies", {
            name: `${TEST_PREFIX}signup-created`,
            org_code: "CORPORATE",
          });
          const created = bodyOf(actual, CompanyWithMembership);
          const companyId = created.company.id;
          const membershipId = created.membership.id;
          assertMatchesFixture(actual, "success-signup-company", {
            [companyId]: "__COMPANY_ID__",
            [membershipId]: "__MEMBERSHIP_ID__",
          });
        }),
      ));

    test("POST /api/account/companies/add", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("add-ok");
          const existing = yield* db.seedCompany("add-existing");
          yield* db.seedMembership(actor.id, existing, "OWNER");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/companies/add", {
            name: `${TEST_PREFIX}add-created`,
            org_code: "PERSONAL",
          });
          const created = bodyOf(actual, CompanyWithMembership);
          assertMatchesFixture(actual, "success-add-company", {
            [created.company.id]: "__COMPANY_ID__",
            [created.membership.id]: "__MEMBERSHIP_ID__",
          });
        }),
      ));

    test("POST /api/account/companies/:companyId (update)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("upd-owner");
          const co = yield* db.seedCompany("upd-target", "PERSONAL");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}`, {
            name: `${TEST_PREFIX}upd-renamed`,
            org_code: "CORPORATE",
          });
          assertMatchesFixture(actual, "success-update-company", { [co]: "__COMPANY_ID__" });
        }),
      ));

    test("GET /api/account/companies/:companyId/members", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("mem-owner");
          const co = yield* db.seedCompany("mem");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "GET", `/api/account/companies/${co}/members`);
          const listed = bodyOf(actual, MembersBody).members[0];
          assertMatchesFixture(actual, "success-members-list", {
            [co]: "__COMPANY_ID__",
            [owner.id]: "__USER_ID__",
            [listed.membership_id]: "__MEMBERSHIP_ID__",
            [owner.email]: "__EMAIL__",
          });
        }),
      ));

    test("GET /api/account/companies/:companyId/invitations", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("invs-owner");
          const co = yield* db.seedCompany("invs");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: `${TEST_PREFIX}invitee@example.com`,
            role: "MEMBER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "GET", `/api/account/companies/${co}/invitations`);
          assertMatchesFixture(actual, "success-invitations-list", {
            [co]: "__COMPANY_ID__",
            [inv.id]: "__INVITATION_ID__",
          });
        }),
      ));

    test("POST /api/account/companies/:companyId/invitations (create)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("inv-create-owner");
          const co = yield* db.seedCompany("inv-create");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}/invitations`, {
            email: `${TEST_PREFIX}new-invitee@example.com`,
            role: "MEMBER",
          });
          const created = bodyOf(actual, InvitationBody);
          assertMatchesFixture(actual, "success-invitation-create", {
            [created.invitation.id]: "__INVITATION_ID__",
          });
        }),
      ));

    test("POST /api/account/companies/:companyId/invitations (reused for pending duplicate)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("inv-reuse-owner");
          const co = yield* db.seedCompany("inv-reuse");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const existing = yield* db.seedInvitation({
            companyId: co,
            email: `${TEST_PREFIX}reuse-invitee@example.com`,
            role: "MEMBER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}/invitations`, {
            email: `${TEST_PREFIX}reuse-invitee@example.com`,
            role: "MEMBER",
          });
          assertMatchesFixture(actual, "success-invitation-reused", {
            [existing.id]: "__INVITATION_ID__",
          });
        }),
      ));

    test("POST /api/account/companies/:companyId/invitations/:invitationId/revoke", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rev-owner");
          const co = yield* db.seedCompany("rev");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: `${TEST_PREFIX}rev-invitee@example.com`,
            role: "MEMBER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/invitations/${inv.id}/revoke`,
          );
          assertMatchesFixture(actual, "success-invitation-revoke");
        }),
      ));

    test("POST /api/account/accept-invitation (OWNER 招待 · inviter 現役 OWNER)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("acc-owner");
          const co = yield* db.seedCompany("acc");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("acc-invitee");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "OWNER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          assertMatchesFixture(actual, "success-accept-invitation", { [co]: "__COMPANY_ID__" });
        }),
      ));

    test("POST /api/account/companies/:companyId/members/:targetUserId/role", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("role-owner");
          const co = yield* db.seedCompany("role");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const target = yield* db.seedUser("role-target");
          yield* db.seedMembership(target.id, co, "MEMBER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${target.id}/role`,
            { role: "ADMIN" },
          );
          assertMatchesFixture(actual, "success-role-change");
          expect((yield* db.readMembership(target.id, co))?.role).toBe("ADMIN");
        }),
      ));

    test("POST /api/account/companies/:companyId/members/:targetUserId/remove (self)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rm-owner");
          const co = yield* db.seedCompany("rm");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const other = yield* db.seedUser("rm-other");
          yield* db.seedMembership(other.id, co, "OWNER");
          const app = buildTestApp(other);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${other.id}/remove`,
          );
          assertMatchesFixture(actual, "success-member-remove-self");
        }),
      ));

    test("POST /api/account/companies/:companyId/transfer-ownership", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("xfer-owner");
          const co = yield* db.seedCompany("xfer");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const target = yield* db.seedUser("xfer-target");
          yield* db.seedMembership(target.id, co, "MEMBER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/transfer-ownership`,
            {
              to_user_id: target.id,
            },
          );
          assertMatchesFixture(actual, "success-transfer-ownership");
          expect((yield* db.readMembership(target.id, co))?.role).toBe("OWNER");
          expect((yield* db.readMembership(owner.id, co))?.role).toBe("ADMIN");
        }),
      ));
  });

  describe("招待の作成の入力の正規化", () => {
    test("POST /api/account/companies/:companyId/invitations は email を小文字にして作る", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("inv-lower-owner");
          const co = yield* db.seedCompany("inv-lower");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const actual = yield* invoke(
            buildTestApp(owner),
            "POST",
            `/api/account/companies/${co}/invitations`,
            { email: `${TEST_PREFIX}Mixed-Case@Example.com`, role: "MEMBER" },
          );
          const created = bodyOf(actual, InvitationBody);
          expect(created.invitation.email).toBe(`${TEST_PREFIX}mixed-case@example.com`);
        }),
      ));
  });

  describe("error catalog (全 route の error tag × status)", () => {
    test("招待の作成が事業所の招待の試行枠を超えると、429 で body は RateLimited", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("inv-quota-owner");
          const co = yield* db.seedCompany("inv-quota");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const hour = new Date().toISOString().slice(0, "YYYY-MM-DDTHH".length);
          testKvStore.set(
            attemptBudgetKey(ATTEMPT_BUDGETS.invitationsPerCompanyHour, `${co}:${hour}`),
            "50",
            3600,
          );
          const actual = yield* invoke(
            buildTestApp(owner),
            "POST",
            `/api/account/companies/${co}/invitations`,
            { email: `${TEST_PREFIX}quota-invitee@example.com`, role: "MEMBER" },
          );
          expect([actual.status, actual.body]).toEqual([429, { _tag: "RateLimited" }]);
        }),
      ));

    test("ADMIN が role=OWNER で招待すると、route でも 403 Forbidden を返す", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("i104-owner");
          const admin = yield* db.seedUser("i104-admin");
          const co = yield* db.seedCompany("i104");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(admin.id, co, "ADMIN");
          const app = buildTestApp(admin);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}/invitations`, {
            email: `${TEST_PREFIX}i104-invitee@example.com`,
            role: "OWNER",
          });
          assertMatchesFixture(actual, "error-invite-owner-as-admin");
        }),
      ));

    test("MEMBER が invitations 発行 → 403 Forbidden (requireMembershipOf minRole=ADMIN)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("mif-owner");
          const memberActor = yield* db.seedUser("mif-member");
          const co = yield* db.seedCompany("mif");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(memberActor.id, co, "MEMBER");
          const app = buildTestApp(memberActor);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}/invitations`, {
            email: `${TEST_PREFIX}mif-invitee@example.com`,
            role: "MEMBER",
          });
          assertMatchesFixture(actual, "error-invitations-forbidden-member");
        }),
      ));

    test("POST /api/account/companies with empty name → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("iv-signup");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/companies", {
            name: "",
            org_code: "CORPORATE",
          });
          assertMatchesFixture(actual, "error-signup-invalid");
        }),
      ));

    test("POST /api/account/companies/add with empty name → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("iv-add");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/companies/add", {
            name: "",
            org_code: "CORPORATE",
          });
          assertMatchesFixture(actual, "error-add-invalid");
        }),
      ));

    test("POST invitations with invalid email → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("iv-inv-owner");
          const co = yield* db.seedCompany("iv-inv");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}/invitations`, {
            email: "not-an-email",
            role: "MEMBER",
          });
          assertMatchesFixture(actual, "error-invitations-invalid");
        }),
      ));

    test("POST update company 未知 companyId → 403 Forbidden (要 OWNER)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("upd-nf");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/companies/cmp_does_not_exist", {
            name: `${TEST_PREFIX}whatever`,
            org_code: "PERSONAL",
          });
          assertMatchesFixture(actual, "error-update-forbidden-nonmember");
        }),
      ));

    test("POST update company (invalid body) → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("upd-iv-owner");
          const co = yield* db.seedCompany("upd-iv");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(app, "POST", `/api/account/companies/${co}`, {
            name: "",
          });
          assertMatchesFixture(actual, "error-update-invalid");
        }),
      ));

    test("POST role change unknown target → 404 NotFound", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rc-nf-owner");
          const co = yield* db.seedCompany("rc-nf");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/u_missing/role`,
            { role: "ADMIN" },
          );
          assertMatchesFixture(actual, "error-role-change-target-not-found");
        }),
      ));

    test("POST role change invalid body → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rc-iv-owner");
          const co = yield* db.seedCompany("rc-iv");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/u_x/role`,
            {
              role: "",
            },
          );
          assertMatchesFixture(actual, "error-role-change-invalid");
        }),
      ));

    test("POST role change ADMIN → OWNER by ADMIN → 403 Forbidden", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rc-fb-owner");
          const admin = yield* db.seedUser("rc-fb-admin");
          const target = yield* db.seedUser("rc-fb-target");
          const co = yield* db.seedCompany("rc-fb");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(admin.id, co, "ADMIN");
          yield* db.seedMembership(target.id, co, "MEMBER");
          const app = buildTestApp(admin);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${target.id}/role`,
            { role: "OWNER" },
          );
          assertMatchesFixture(actual, "error-role-change-owner-by-admin");
        }),
      ));

    test("POST role change 唯一の OWNER 降格 → 409 LastOwner", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rc-lo-owner");
          const co = yield* db.seedCompany("rc-lo");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${owner.id}/role`,
            { role: "MEMBER" },
          );
          assertMatchesFixture(actual, "error-role-change-last-owner");
        }),
      ));

    test("POST transfer-ownership unknown target → 404 NotFound", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("xfer-nf-owner");
          const co = yield* db.seedCompany("xfer-nf");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/transfer-ownership`,
            {
              to_user_id: "u_missing",
            },
          );
          assertMatchesFixture(actual, "error-transfer-target-not-found");
        }),
      ));

    test("POST transfer-ownership self → 400 InvalidArgument", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("xfer-self-owner");
          const co = yield* db.seedCompany("xfer-self");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/transfer-ownership`,
            {
              to_user_id: owner.id,
            },
          );
          assertMatchesFixture(actual, "error-transfer-self");
        }),
      ));

    test("POST transfer-ownership target already OWNER → 400 AlreadyOwner", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("xfer-ao-owner");
          const other = yield* db.seedUser("xfer-ao-other");
          const co = yield* db.seedCompany("xfer-ao");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(other.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/transfer-ownership`,
            {
              to_user_id: other.id,
            },
          );
          assertMatchesFixture(actual, "error-transfer-already-owner");
        }),
      ));

    test("POST transfer-ownership by non-owner → 403 Forbidden", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("xfer-fb-owner");
          const admin = yield* db.seedUser("xfer-fb-admin");
          const co = yield* db.seedCompany("xfer-fb");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(admin.id, co, "ADMIN");
          const app = buildTestApp(admin);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/transfer-ownership`,
            {
              to_user_id: owner.id,
            },
          );
          assertMatchesFixture(actual, "error-transfer-forbidden");
        }),
      ));

    test("POST remove member unknown target → 404 NotFound", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rm-nf-owner");
          const co = yield* db.seedCompany("rm-nf");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/u_missing/remove`,
          );
          assertMatchesFixture(actual, "error-remove-target-not-found");
        }),
      ));

    test("POST remove OWNER by non-owner → 403 Forbidden (canRemoveTarget)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rm-fb-owner");
          const admin = yield* db.seedUser("rm-fb-admin");
          const co = yield* db.seedCompany("rm-fb");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(admin.id, co, "ADMIN");
          const app = buildTestApp(admin);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${owner.id}/remove`,
          );
          assertMatchesFixture(actual, "error-remove-owner-by-admin");
        }),
      ));

    test("POST remove 唯一の OWNER 自己退会 → 409 LastOwner", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rm-lo-owner");
          const co = yield* db.seedCompany("rm-lo");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/members/${owner.id}/remove`,
          );
          assertMatchesFixture(actual, "error-remove-last-owner");
        }),
      ));

    test("POST accept-invitation invalid body → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("acc-iv");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {});
          assertMatchesFixture(actual, "error-accept-invalid");
        }),
      ));

    test("POST accept-invitation unknown token → 404 NotFound", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("acc-nf");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: "does-not-exist",
          });
          assertMatchesFixture(actual, "error-accept-token-not-found");
        }),
      ));

    test("POST accept-invitation email mismatch → 403 EmailMismatch", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("acc-em-owner");
          const co = yield* db.seedCompany("acc-em");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("acc-em-invitee");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: `${TEST_PREFIX}other-invitee@example.com`,
            role: "MEMBER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          assertMatchesFixture(actual, "error-accept-email-mismatch");
        }),
      ));

    test("POST accept-invitation expired → 410 ExpiredOrUsed", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("acc-ex-owner");
          const co = yield* db.seedCompany("acc-ex");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("acc-ex-invitee");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "MEMBER",
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          assertMatchesFixture(actual, "error-accept-expired");
        }),
      ));

    test("POST revoke unknown invitation → 404 NotFoundOrNotPending", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("rev-nf-owner");
          const co = yield* db.seedCompany("rev-nf");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const actual = yield* invoke(
            app,
            "POST",
            `/api/account/companies/${co}/invitations/inv_missing/revoke`,
          );
          assertMatchesFixture(actual, "error-revoke-not-found");
        }),
      ));

    test.each([
      "MEMBER",
      "ADMIN",
    ] as const)("POST /api/account/companies/:companyId/delete %s → 403 Forbidden、無変更", (role) =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("del-fb-owner");
          const actor = yield* db.seedUser("del-fb-actor");
          const co = yield* db.seedCompany("del-fb");
          yield* db.seedMembership(owner.id, co, "OWNER");
          yield* db.seedMembership(actor.id, co, role);
          const actual = yield* invoke(
            buildTestApp(actor),
            "POST",
            `/api/account/companies/${co}/delete`,
          );
          assertMatchesFixture(actual, "error-delete-forbidden");
          expect((yield* db.readCompany(co))?.activationStatus).toBe("ACTIVE");
          expect(yield* db.countMemberships(co)).toBe(2);
        }),
      ));

    test("POST /api/account/companies/:companyId/delete 非メンバー × {unknown, DELETED, ACTIVE} → 同一の 403 Forbidden", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("del-nm");
          const deleted = yield* db.seedCompany("del-nm-deleted");
          yield* db.markCompanyDeleted(deleted);
          const active = yield* db.seedCompany("del-nm-active");
          const app = buildTestApp(actor);
          const unknown = yield* invoke(
            app,
            "POST",
            "/api/account/companies/cmp_does_not_exist/delete",
          );
          const onDeleted = yield* invoke(app, "POST", `/api/account/companies/${deleted}/delete`);
          const onActive = yield* invoke(app, "POST", `/api/account/companies/${active}/delete`);
          assertMatchesFixture(unknown, "error-delete-forbidden");
          expect(onDeleted).toEqual(unknown);
          expect(onActive).toEqual(unknown);
          expect((yield* db.readCompany(active))?.activationStatus).toBe("ACTIVE");
        }),
      ));

    test("POST /api/account/companies/:companyId/delete OWNER → 200、同じ actor の再送は 403 Forbidden", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("del-ok-owner");
          const target = yield* db.seedCompany("del-ok-target");
          const other = yield* db.seedCompany("del-ok-other");
          yield* db.seedMembership(owner.id, target, "OWNER");
          yield* db.seedMembership(owner.id, other, "OWNER");
          const app = buildTestApp(owner);
          const first = yield* invoke(app, "POST", `/api/account/companies/${target}/delete`);
          assertMatchesFixture(first, "success-delete-company");
          expect((yield* db.readCompany(target))?.activationStatus).toBe("DELETED");
          const again = yield* invoke(app, "POST", `/api/account/companies/${target}/delete`);
          assertMatchesFixture(again, "error-delete-forbidden");
        }),
      ));

    test("POST /api/account/current-company invalid body → 400 (decode 失敗、body 無し)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("cur-iv");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/current-company", {});
          assertMatchesFixture(actual, "error-current-company-invalid");
        }),
      ));

    test("POST /api/account/current-company unknown target → 403 Forbidden", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const actor = yield* db.seedUser("cur-fb");
          const app = buildTestApp(actor);
          const actual = yield* invoke(app, "POST", "/api/account/current-company", {
            company_id: "cmp_not_membership",
          });
          assertMatchesFixture(actual, "error-current-company-forbidden");
        }),
      ));
  });

  describe("401 は 400/403/404 より先に返る (順序保証)", () => {
    test("cookie 無しで invalid body 付き invite → 401 Unauthorized (400 に落ちない)", () =>
      run(
        Effect.gen(function* () {
          const app = buildTestApp(null);
          const actual = yield* invoke(app, "POST", "/api/account/companies/co_x/invitations", {
            email: "not-an-email",
            role: "OWNER",
          });
          expect(actual.status).toBe(401);
          expect(actual.body).toEqual({ _tag: "Unauthorized" });
        }),
      ));

    test("cookie 無しで unknown companyId 付き role change → 401 Unauthorized (403/404 に落ちない)", () =>
      run(
        Effect.gen(function* () {
          const app = buildTestApp(null);
          const actual = yield* invoke(
            app,
            "POST",
            "/api/account/companies/cmp_missing/members/u_missing/role",
            { role: "ADMIN" },
          );
          expect(actual.status).toBe(401);
          expect(actual.body).toEqual({ _tag: "Unauthorized" });
        }),
      ));

    test("cookie 無しで delete → unknown / ACTIVE の両方が同一の 401 Unauthorized", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const active = yield* db.seedCompany("del-401-active");
          const app = buildTestApp(null);
          const unknown = yield* invoke(app, "POST", "/api/account/companies/cmp_missing/delete");
          const onActive = yield* invoke(app, "POST", `/api/account/companies/${active}/delete`);
          expect(unknown.status).toBe(401);
          expect(unknown.body).toEqual({ _tag: "Unauthorized" });
          expect(onActive).toEqual(unknown);
        }),
      ));
  });

  describe("getSession が同期 throw (期限切れ cookie の DI 差替相当) しても fail-closed で 401", () => {
    test("所属のある actor でも getSession が同期 throw すれば 401 Unauthorized", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("d02-owner");
          const co = yield* db.seedCompany("d02");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner, {
            getSession: () =>
              tryAuthApi(() => {
                throw new Error("sync throw simulating expired session lookup");
              }),
          });
          const actual = yield* invoke(app, "GET", "/api/account/memberships");
          expect(actual.status).toBe(401);
          expect(actual.body).toEqual({ _tag: "Unauthorized" });
        }),
      ));
  });

  describe("応答の Content-Type", () => {
    test("成功 response の Content-Type", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("ct-owner");
          const co = yield* db.seedCompany("ct");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const app = buildTestApp(owner);
          const res = yield* requestApp(
            app,
            `http://localhost/api/account/companies/${co}/members`,
          );
          expect(res.headers.get("content-type")).toBe("application/json");
        }),
      ));

    test("error response の Content-Type", () =>
      run(
        Effect.gen(function* () {
          const app = buildTestApp(null);
          const res = yield* requestApp(app, "http://localhost/api/account/memberships");
          expect(res.status).toBe(401);
          expect(res.headers.get("content-type")).toBe("application/json");
        }),
      ));
  });

  describe("accept-invitation の reused の短絡は route でも効く", () => {
    test("既所属 member が PENDING invitation を再 accept → 200 reused", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("m01-r-owner");
          const co = yield* db.seedCompany("m01-r");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("m01-r-invitee");
          yield* db.seedMembership(invitee.id, co, "MEMBER");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "MEMBER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          expect(actual.status).toBe(200);
          expect(actual.body).toEqual({ ok: true, company_id: co, reused: true });
          expect((yield* db.readInvitation(inv.id))?.status).toBe("PENDING");
        }),
      ));

    test("既所属 member が 期限切れ invitation を再 accept → 200 reused (isAcceptable より前に短絡)", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("m01-e-owner");
          const co = yield* db.seedCompany("m01-e");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("m01-e-invitee");
          yield* db.seedMembership(invitee.id, co, "MEMBER");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "MEMBER",
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          expect(actual.status).toBe(200);
          expect(actual.body).toEqual({ ok: true, company_id: co, reused: true });
        }),
      ));

    test.each([
      "ACCEPTED",
      "REVOKED",
    ] as const)("既所属 member が %s の invitation を再 accept → 200 reused で、invitation の状態と所属は変わらない", (status) =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser(`m01-${status}-owner`);
          const co = yield* db.seedCompany(`m01-${status}`);
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser(`m01-${status}-invitee`);
          yield* db.seedMembership(invitee.id, co, "MEMBER");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "MEMBER",
            invitedByUserId: owner.id,
            status,
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          expect(actual.status).toBe(200);
          expect(actual.body).toEqual({ ok: true, company_id: co, reused: true });
          expect((yield* db.readInvitation(inv.id))?.status).toBe(status);
          expect(
            (yield* db.readMemberships(invitee.id)).filter((m) => m.companyId === co),
          ).toHaveLength(1);
        }),
      ));
  });

  describe("accept 経路の副作用は変わらない", () => {
    test("正常 accept (現役 OWNER 招待者) では invitation_accept_rejected event が 0 件", () =>
      run(
        Effect.gen(function* () {
          const db = yield* TestDb;
          const owner = yield* db.seedUser("ra-owner");
          const co = yield* db.seedCompany("ra");
          yield* db.seedMembership(owner.id, co, "OWNER");
          const invitee = yield* db.seedUser("ra-invitee");
          const inv = yield* db.seedInvitation({
            companyId: co,
            email: invitee.email,
            role: "OWNER",
            invitedByUserId: owner.id,
          });
          const app = buildTestApp(invitee);
          const actual = yield* invoke(app, "POST", "/api/account/accept-invitation", {
            invitation_token: inv.token,
          });
          expect(actual.status).toBe(200);

          expect((yield* db.readAuditRows(invitee.id, "invitation_accept_rejected")).length).toBe(
            0,
          );
          expect((yield* db.readInvitation(inv.id))?.status).toBe("ACCEPTED");
          expect(yield* db.readMembership(invitee.id, co)).toBeDefined();
        }),
      ));
  });
});

describe("GET /api/account/memberships の ACTIVE filter (redirect loop の 2 者契約 pin)", () => {
  beforeEach(cleanup);

  test("DELETED company のみ所属する user には memberships が空配列で返る", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("mem-deleted-only");
        const co = yield* db.seedCompany("mem-deleted-only");
        yield* db.seedMembership(actor.id, co, "OWNER");
        yield* db.markCompanyDeleted(co);

        const actual = yield* invoke(buildTestApp(actor), "GET", "/api/account/memberships");

        expect(actual.status).toBe(200);
        expect(actual.body).toEqual({ current_company_id: null, memberships: [] });
      }),
    ));
});

describe("GET /api/account/companies/:companyId/members の並び", () => {
  beforeEach(cleanup);

  test("メンバーは登録の順ではなく参加の古い順に並ぶ", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const co = yield* db.seedCompany("members-order");
        const third = yield* db.seedUser("members-order-third");
        const second = yield* db.seedUser("members-order-second");
        const first = yield* db.seedUser("members-order-first");
        yield* db.seedMembership(third.id, co, "MEMBER", new Date("2026-03-01T00:00:00Z"));
        yield* db.seedMembership(second.id, co, "MEMBER", new Date("2026-02-01T00:00:00Z"));
        yield* db.seedMembership(first.id, co, "OWNER", new Date("2026-01-01T00:00:00Z"));

        const actual = yield* invoke(
          buildTestApp(third),
          "GET",
          `/api/account/companies/${co}/members`,
        );

        const body = bodyOf(actual, MembersBody);
        expect(body.members.map((member) => member.user_id)).toEqual([
          first.id,
          second.id,
          third.id,
        ]);
      }),
    ));
});

describe("GET /api/account/companies/:companyId/invitations の期限", () => {
  beforeEach(cleanup);

  test("期限切れの未対応の招待は一覧に出ず、期限内の未対応の招待だけが出る", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("invs-expiry-owner");
        const co = yield* db.seedCompany("invs-expiry");
        yield* db.seedMembership(owner.id, co, "OWNER");
        const expired = yield* db.seedInvitation({
          companyId: co,
          email: `${TEST_PREFIX}expired@example.com`,
          role: "MEMBER",
          invitedByUserId: owner.id,
          expiresAt: new Date(Date.now() - 60_000),
        });
        const valid = yield* db.seedInvitation({
          companyId: co,
          email: `${TEST_PREFIX}valid@example.com`,
          role: "MEMBER",
          invitedByUserId: owner.id,
        });

        const actual = yield* invoke(
          buildTestApp(owner),
          "GET",
          `/api/account/companies/${co}/invitations`,
        );

        expect(actual.status).toBe(200);
        const body = bodyOf(actual, InvitationIdsBody);
        expect(body.invitations.map((inv) => inv.id)).toEqual([valid.id]);
        expect(body.invitations.map((inv) => inv.id)).not.toContain(expired.id);
      }),
    ));
});

const MembershipsBody = Schema.Struct({
  current_company_id: Schema.NullOr(Schema.String),
  memberships: Schema.Array(Schema.Struct({ company_id: Schema.String })),
});

describe("GET /api/account/memberships の current_company_id", () => {
  beforeEach(cleanup);

  test("保存された current 事業所が一覧の先頭でなくても、その値を返す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("cur-second");
        const first = yield* db.seedCompany("cur-first");
        const second = yield* db.seedCompany("cur-second");
        yield* db.seedMembership(actor.id, first, "OWNER");
        yield* db.seedMembership(actor.id, second, "MEMBER");

        const listed = yield* invoke(buildTestApp(actor), "GET", "/api/account/memberships");
        const notFirst = bodyOf(listed, MembershipsBody).memberships.at(-1)?.company_id ?? "";
        yield* db.setLastUsedCompany(actor.id, notFirst);
        const actual = yield* invoke(buildTestApp(actor), "GET", "/api/account/memberships");

        const body = bodyOf(actual, MembershipsBody);
        expect(actual.status).toBe(200);
        expect(body.memberships[0]?.company_id).not.toBe(notFirst);
        expect(body.current_company_id).toBe(notFirst);
      }),
    ));

  test("保存された current 事業所が所属していない事業所の時は、一覧に無い値を返さず、先頭の所属へも置き換えない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("cur-stale");
        const member = yield* db.seedCompany("cur-member");
        const stale = yield* db.seedCompany("cur-stale");
        yield* db.seedMembership(actor.id, member, "OWNER");
        yield* db.setLastUsedCompany(actor.id, stale);

        const actual = yield* invoke(buildTestApp(actor), "GET", "/api/account/memberships");

        const body = bodyOf(actual, MembershipsBody);
        expect(actual.status).toBe(200);
        expect(body.memberships).toHaveLength(1);
        expect(body.current_company_id).toBeNull();
      }),
    ));
});
