import type { CompanyId, MembershipAnswer } from "@taimei-code/auth-client/consumer-api";
import { Effect } from "effect";
import type { DbError } from "../errors";
import { MembershipRepo } from "../membership/ports";
import { isActiveCompany } from "./policy";
import { CompanyRepo } from "./ports";

export const membershipAnswerOf = Effect.fnUntraced(function* (
  companyId: CompanyId,
  userIds: readonly string[],
): Effect.fn.Return<MembershipAnswer, DbError, CompanyRepo | MembershipRepo> {
  const company = yield* CompanyRepo.use((repo) => repo.findCompanyById(companyId));
  if (company === undefined) return { _tag: "NotFound" };
  if (!isActiveCompany(company)) return { _tag: "Deleted" };
  const memberUserIds = yield* MembershipRepo.use((repo) =>
    repo.findMemberUserIds(companyId, userIds),
  );
  return { _tag: "Active", memberUserIds };
});
