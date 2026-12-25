import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { is, type SQL, sql } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import { db } from "../client";
import { ORG_CODES, ROLES } from "../enums";
import { failureOf } from "./failure-text";
import * as schema from "../schema";
import { readInvitation, readMembership } from "../testing/read";
import { createSeed } from "../testing/seed";

const seed = createSeed("dbrole-test-");

type Target = {
  readonly memberId: string;
  readonly newcomerId: string;
  readonly companyId: string;
};

const insertMembership = (role: string) => (t: Target) =>
  sql`INSERT INTO membership (id, user_id, company_id, role)
    VALUES ('mbr_raw_bad', ${t.newcomerId}, ${t.companyId}, ${role})`;

describe("role と org_code の CHECK 制約", () => {
  beforeAll(seed.cleanup);
  afterAll(seed.cleanup);

  test("ROLES の全値は membership と invitation に、ORG_CODES の全値は company に入る", async () => {
    const owner = await seed.seedUser("owner");
    const companyId = await seed.seedCompany("all");
    for (const role of ROLES) {
      const user = await seed.seedUser(`m-${role}`);
      await seed.seedMembership(user.id, companyId, role);
      const email = `dbrole-test-${role}@example.com`;
      const invited = { companyId, email, role, invitedByUserId: owner.id };
      const { id } = await seed.seedInvitation(invited);
      expect((await readMembership(user.id, companyId))?.role).toBe(role);
      expect((await readInvitation(id))?.role).toBe(role);
    }
    for (const orgCode of ORG_CODES) {
      expect(await seed.seedCompany(`org-${orgCode}`, orgCode)).toBeString();
    }
  });

  test.each<[string, string, (t: Target) => SQL]>([
    [
      "知らない role の membership の INSERT",
      "membership_role_check",
      insertMembership("SUPERVISOR"),
    ],
    ["小文字の role の membership の INSERT", "membership_role_check", insertMembership("owner")],
    ["空の role の membership の INSERT", "membership_role_check", insertMembership("")],
    [
      "知らない role への membership の UPDATE",
      "membership_role_check",
      (t) => sql`UPDATE membership SET role = 'SUPERVISOR' WHERE user_id = ${t.memberId}`,
    ],
    [
      "知らない role の invitation の INSERT",
      "invitation_role_check",
      (t) => sql`INSERT INTO invitation
        (id, company_id, email, role, token, expires_at, invited_by_user_id)
        VALUES ('inv_raw_bad', ${t.companyId}, 'bad@example.com', 'SUPERVISOR', 'tok_raw_bad',
          now() + interval '1 day', ${t.memberId})`,
    ],
    [
      "知らない org_code への company の UPDATE",
      "company_org_code_check",
      (t) => sql`UPDATE company SET org_code = 'GOVERNMENT' WHERE id = ${t.companyId}`,
    ],
  ])("%s は %s で失敗する", async (title, constraint, statement) => {
    const member = await seed.seedUser(`${title}-member`);
    const newcomer = await seed.seedUser(`${title}-newcomer`);
    const companyId = await seed.seedCompany(title);
    await seed.seedMembership(member.id, companyId, "OWNER");
    const target = { memberId: member.id, newcomerId: newcomer.id, companyId };

    const failure = await failureOf(() => db.execute(statement(target)));

    expect(failure).toContain(constraint);
  });

  test("CHECK 制約は値を placeholder にせず SQL に埋め込む (placeholder だと drizzle-kit の migration で制約が壊れる)", () => {
    const dialect = new PgDialect();
    const checks = Object.values(schema)
      .filter((value) => is(value, PgTable))
      .flatMap((table) => getTableConfig(table).checks);
    expect(checks.length).toBeGreaterThan(0);
    for (const check of checks) expect(dialect.sqlToQuery(check.value).params).toEqual([]);
  });
});
