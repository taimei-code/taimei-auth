import { expect, test } from "bun:test";
import { appendAuditLogs } from "@/db/repositories/audit-log";
import { type CompanyRow, type LockedCompany, softDeleteCompany } from "@/db/repositories/company";
import { insertInvitation, markInvitationRevoked } from "@/db/repositories/invitation";
import { insertRecoveryCodes } from "@/db/repositories/mfa-totp";
import type { DbTx } from "@/db/transaction";

const _writesNeedProof = (tx: DbTx, row: CompanyRow) => {
  // @ts-expect-error 事業所の下の書き込みは、lockCompanyById が返した値だけを受ける
  const _call1 = markInvitationRevoked({ tx, row }, "inv");
  // @ts-expect-error transaction は、事業所の行の lock の証拠にならない
  const _call2 = softDeleteCompany(tx);
  // @ts-expect-error transaction の要る書き込みは、接続を省けない
  const _call3 = insertRecoveryCodes([]);
  // @ts-expect-error transaction の要る書き込みは、接続を省けない
  const _call4 = appendAuditLogs([]);
};

const _invitingNeedsActiveCompany = (
  locked: LockedCompany,
  invited: Parameters<typeof insertInvitation>[1],
) =>
  // @ts-expect-error 招待を足せるのは、lockActiveCompanyById が返した、使える事業所だけ
  insertInvitation(locked, invited);

test("事業所の下の書き込みは lock の証拠を、transaction の要る書き込みは tx を省けず、削除済みかを見ていない事業所には招待を足せない (typecheck で検査する)", () => {
  expect(true).toBe(true);
});
