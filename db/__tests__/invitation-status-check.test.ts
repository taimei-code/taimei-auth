import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { readInvitation } from "../testing/read";
import { createSeed } from "../testing/seed";

const seed = createSeed("dbinvstatus-test-");

const STATUSES = ["PENDING", "ACCEPTED", "REVOKED"] as const;
const PRESENCE = [false, true] as const;

type Combination = {
  readonly status: (typeof STATUSES)[number];
  readonly accepted: boolean;
  readonly revoked: boolean;
  readonly used: boolean;
};

const labelOf = (c: Combination) =>
  `${c.status}/accepted_at=${c.accepted ? "set" : "null"}/revoked_at=${c.revoked ? "set" : "null"}/used_at=${c.used ? "set" : "null"}`;

const ALL_COMBINATIONS: readonly Combination[] = STATUSES.flatMap((status) =>
  PRESENCE.flatMap((accepted) =>
    PRESENCE.flatMap((revoked) => PRESENCE.map((used) => ({ status, accepted, revoked, used }))),
  ),
);

const VALID_LABELS = new Set([
  "PENDING/accepted_at=null/revoked_at=null/used_at=null",
  "ACCEPTED/accepted_at=set/revoked_at=null/used_at=set",
  "REVOKED/accepted_at=null/revoked_at=set/used_at=set",
]);

const VALID = ALL_COMBINATIONS.filter((c) => VALID_LABELS.has(labelOf(c)));
const INVALID = ALL_COMBINATIONS.filter((c) => !VALID_LABELS.has(labelOf(c)));

const timestampOf = (present: boolean) => (present ? sql`now()` : sql`NULL`);

const insertRaw = (companyId: string, inviterId: string, c: Combination, n: number) =>
  db.execute(
    sql`INSERT INTO invitation (id, company_id, email, role, token, expires_at, invited_by_user_id, status, accepted_at, revoked_at, used_at)
        VALUES (${`inv_raw_${n}`}, ${companyId}, ${`raw-${n}@example.com`}, 'MEMBER', ${`tok_raw_${n}`}, now() + interval '1 day', ${inviterId}, ${c.status}, ${timestampOf(c.accepted)}, ${timestampOf(c.revoked)}, ${timestampOf(c.used)})`,
  );

const updateRaw = (invitationId: string, c: Combination) =>
  db.execute(
    sql`UPDATE invitation SET status = ${c.status}, accepted_at = ${timestampOf(c.accepted)}, revoked_at = ${timestampOf(c.revoked)}, used_at = ${timestampOf(c.used)} WHERE id = ${invitationId}`,
  );

const CHECK_VIOLATION =
  /new row for relation "invitation" violates check constraint "invitation_\w+"/;

const failureOf = async (run: () => PromiseLike<unknown>) =>
  run().then(
    () => undefined,
    (e: unknown) => String((e as { cause?: unknown }).cause ?? e),
  );

const countInvitationsOf = async (companyId: string) => {
  const { rows } = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM invitation WHERE company_id = ${companyId}`,
  );
  return rows[0]?.n;
};

describe("invitation の状態と時刻の列の組", () => {
  beforeAll(seed.cleanup);
  afterAll(seed.cleanup);

  test("有効な 3 通り (未対応、受諾済み、取消済み) の組は INSERT できる", async () => {
    const inviter = await seed.seedUser("valid-inviter");
    const company = await seed.seedCompany("valid");
    for (const [n, c] of VALID.entries()) {
      expect(await failureOf(() => insertRaw(company, inviter.id, c, n))).toBeUndefined();
    }
    expect(await countInvitationsOf(company)).toBe(3);
  });

  test("無効な 21 通りの組は、どれも INSERT が check 制約の違反で失敗し、行は残らない", async () => {
    const inviter = await seed.seedUser("invalid-inviter");
    const company = await seed.seedCompany("invalid");
    const outcomes = await Promise.all(
      INVALID.map(async (c, n) => ({
        label: labelOf(c),
        matched: CHECK_VIOLATION.test(
          (await failureOf(() => insertRaw(company, inviter.id, c, n))) ?? "",
        ),
      })),
    );
    expect(outcomes.filter((o) => !o.matched).map((o) => o.label)).toEqual([]);
    expect(await countInvitationsOf(company)).toBe(0);
  });

  test("既存の未対応の招待を、無効な 21 通りの組へ UPDATE すると、どれも check 制約の違反で失敗し、行は変わらない", async () => {
    const inviter = await seed.seedUser("update-inviter");
    const company = await seed.seedCompany("update");
    const target = await seed.seedInvitation({
      companyId: company,
      email: "update-invitee@example.com",
      role: "MEMBER",
      invitedByUserId: inviter.id,
    });
    const outcomes: { label: string; matched: boolean }[] = [];
    for (const c of INVALID) {
      const failure = await failureOf(() => updateRaw(target.id, c));
      outcomes.push({ label: labelOf(c), matched: CHECK_VIOLATION.test(failure ?? "") });
    }
    expect(outcomes.filter((o) => !o.matched).map((o) => o.label)).toEqual([]);
    const row = await readInvitation(target.id);
    expect([row?.status, row?.acceptedAt, row?.revokedAt, row?.usedAt]).toEqual([
      "PENDING",
      null,
      null,
      null,
    ]);
  });

  test("既存の未対応の招待を、受諾済みや取消済みの有効な組へ UPDATE できる", async () => {
    const inviter = await seed.seedUser("move-inviter");
    const company = await seed.seedCompany("move");
    for (const c of VALID.filter((v) => v.status !== "PENDING")) {
      const target = await seed.seedInvitation({
        companyId: company,
        email: `move-${c.status}@example.com`,
        role: "MEMBER",
        invitedByUserId: inviter.id,
      });
      expect(await failureOf(() => updateRaw(target.id, c))).toBeUndefined();
      expect((await readInvitation(target.id))?.status).toBe(c.status);
    }
  });
});
