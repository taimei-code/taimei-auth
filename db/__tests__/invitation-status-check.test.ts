import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { readInvitation } from "../testing/read";
import { createSeed } from "../testing/seed";
import { failureOf } from "./failure-text";

const seed = createSeed("dbinvstatus-test-");

const COMBINATIONS = ["PENDING", "ACCEPTED", "REVOKED"].flatMap((status) =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => ({
    status,
    accepted: (bits & 4) !== 0,
    revoked: (bits & 2) !== 0,
    used: (bits & 1) !== 0,
  })),
);

const VALID = [
  { status: "PENDING", accepted: false, revoked: false, used: false },
  { status: "ACCEPTED", accepted: true, revoked: false, used: true },
  { status: "REVOKED", accepted: false, revoked: true, used: true },
];
const INVALID = COMBINATIONS.filter((c) => !VALID.some((v) => Bun.deepEquals(c, v)));

const at = (present: boolean) => (present ? sql`now()` : sql`NULL`);

const CHECK_VIOLATION =
  /new row for relation "invitation" violates check constraint "invitation_\w+"/;

describe("invitation の状態と時刻の列の組", () => {
  beforeAll(seed.cleanup);
  afterAll(seed.cleanup);

  test("24 通りのうち INSERT できるのは未対応・受諾済み・取消済みの 3 通りだけで、残りは check 制約の違反になる", async () => {
    const inviter = await seed.seedUser("inserter");
    const company = await seed.seedCompany("insert");
    const inserted: typeof COMBINATIONS = [];
    for (const [n, c] of COMBINATIONS.entries()) {
      const failure = await failureOf(() =>
        db.execute(
          sql`INSERT INTO invitation (id, company_id, email, role, token, expires_at, invited_by_user_id, status, accepted_at, revoked_at, used_at)
              VALUES (${`inv_raw_${n}`}, ${company}, ${`raw-${n}@example.com`}, 'MEMBER', ${`tok_raw_${n}`}, now() + interval '1 day', ${inviter.id}, ${c.status}, ${at(c.accepted)}, ${at(c.revoked)}, ${at(c.used)})`,
        ),
      );
      if (failure === undefined) inserted.push(c);
      else expect(failure).toMatch(CHECK_VIOLATION);
    }
    expect(inserted).toEqual(VALID);
  });

  test("未対応の招待を無効な組へ UPDATE すると、どれも check 制約の違反で失敗し、行は変わらない", async () => {
    const inviter = await seed.seedUser("updater");
    const company = await seed.seedCompany("update");
    const target = await seed.seedInvitation({
      companyId: company,
      email: "update-invitee@example.com",
      role: "MEMBER",
      invitedByUserId: inviter.id,
    });
    for (const c of INVALID) {
      const failure = await failureOf(() =>
        db.execute(
          sql`UPDATE invitation SET status = ${c.status}, accepted_at = ${at(c.accepted)}, revoked_at = ${at(c.revoked)}, used_at = ${at(c.used)} WHERE id = ${target.id}`,
        ),
      );
      expect(failure).toMatch(CHECK_VIOLATION);
    }
    const row = await readInvitation(target.id);
    expect([row?.status, row?.acceptedAt, row?.revokedAt, row?.usedAt]).toEqual([
      "PENDING",
      null,
      null,
      null,
    ]);
  });
});
