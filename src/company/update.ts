import { Effect } from "effect";
import type { OrgCode } from "@/db/repositories/company";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx } from "../audit/append";
import { NotFound } from "../failures";
import { requireMembershipOf, type VerifiedMember } from "../membership/guard";
import { Transaction } from "../transaction";
import { CompanyRepo } from "../repositories";

type UpdateCompanyInput = { name: string; orgCode: OrgCode };

export const updateCompanyInfo = Effect.fnUntraced(function* (
  member: VerifiedMember<"OWNER">,
  input: UpdateCompanyInput,
) {
  const actorUserId = member.actor.id;
  const { companyId } = member;
  const companies = yield* CompanyRepo;
  const tx = yield* Transaction;

  return yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const locked = yield* companies.lockActiveCompanyById(t, companyId);
      if (!locked) return yield* new NotFound();
      yield* requireMembershipOf(member.actor, locked, "OWNER");
      const row = yield* companies.updateCompany(locked, input);
      if (!row) return yield* new NotFound();
      yield* appendAuditInTx(t, {
        eventType: "company_updated",
        userId: actorUserId,
        payload: {
          company_id: companyId,
          before: { name: locked.row.name, org_code: locked.row.orgCode },
          after: { name: input.name, org_code: input.orgCode },
        },
      });
      return { company: row };
    }),
  );
});
