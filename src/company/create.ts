import { Effect } from "effect";
import type { CompanyRow, OrgCode } from "@/db/repositories/company";
import type { MembershipRow } from "@/db/repositories/membership";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx } from "../audit/append";
import { generateCompanyId, generateMembershipId } from "../id-generator";
import { applyJoin } from "../membership/apply-change";
import { CompanyRepo, MembershipRepo } from "../repositories";
import { Transaction } from "../transaction";
import { AlreadyExists } from "./errors";

type CreateCompanyInput = { name: string; orgCode: OrgCode };

export type CreatedCompany = { company: CompanyRow; membership: MembershipRow };

const createCompanyWithOwner = Effect.fnUntraced(function* (
  tx: DbTx,
  userId: string,
  input: CreateCompanyInput,
) {
  const companies = yield* CompanyRepo;

  const companyId = generateCompanyId();
  const created = yield* companies.insertCompany(
    { id: companyId, name: input.name, orgCode: input.orgCode },
    tx,
  );
  const membership = yield* applyJoin(tx, {
    id: generateMembershipId(),
    userId,
    companyId,
    role: "OWNER",
  });
  yield* appendAuditInTx(tx, {
    eventType: "company_created",
    userId,
    payload: {
      company_id: companyId,
      name: input.name,
      org_code: input.orgCode,
      created_by_user_id: userId,
    },
  });
  return { company: created, membership } satisfies CreatedCompany;
});

export const createSignupCompany = Effect.fnUntraced(function* (
  userId: string,
  input: CreateCompanyInput,
) {
  const memberships = yield* MembershipRepo;
  const tx = yield* Transaction;

  return yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      yield* memberships.lockMembershipChangesOfUser(t, userId);
      if ((yield* memberships.countActiveMembershipsByUserId(userId, t)) > 0) {
        return yield* new AlreadyExists();
      }
      return yield* createCompanyWithOwner(t, userId, input);
    }),
  );
});

export const addCompany = Effect.fnUntraced(function* (userId: string, input: CreateCompanyInput) {
  const tx = yield* Transaction;
  return yield* tx.run((t) => createCompanyWithOwner(t, userId, input));
});
