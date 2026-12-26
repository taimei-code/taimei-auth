import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { auditedUserAgent } from "../audited-user-agent";
import { db } from "../client";
import { appendAuditLog } from "../repositories/audit-log";
import { auditLog } from "../schema";

const userId = "audited-user-agent-test";

afterAll(async () => {
  await db.delete(auditLog).where(eq(auditLog.userId, userId));
});

test("512 文字目で絵文字が切れる時は絵文字ごと落とし、jsonb に記帳できる (Postgres は対にならない surrogate を拒む)", async () => {
  const userAgent = auditedUserAgent(`${"a".repeat(511)}😀`);
  expect<string>(userAgent).toBe("a".repeat(511));

  await appendAuditLog({ eventType: "mfa_enabled", userId, payload: { ip: null, userAgent } });

  const rows = await db.select().from(auditLog).where(eq(auditLog.userId, userId));
  expect(rows.map(({ payload }) => payload)).toEqual([{ ip: null, userAgent }]);
});
