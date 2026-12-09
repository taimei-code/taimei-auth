import { Effect } from "effect";
import { MembershipRepo } from "../membership/ports";
import { isActiveCompany } from "./policy";
import { CompanyRepo } from "./ports";

type MembershipAnswer =
  | { readonly _tag: "Active"; readonly memberUserIds: readonly string[] }
  | { readonly _tag: "Deleted" }
  | { readonly _tag: "NotFound" };

export const membershipAnswerOf = Effect.fnUntraced(function* (
  companyId: string,
  userIds: readonly string[],
) {
  const company = yield* CompanyRepo.use((repo) => repo.findCompanyById(companyId));
  if (company === undefined) return { _tag: "NotFound" } satisfies MembershipAnswer;
  if (!isActiveCompany(company)) return { _tag: "Deleted" } satisfies MembershipAnswer;
  const memberUserIds = yield* MembershipRepo.use((repo) =>
    repo.findMemberUserIds(companyId, userIds),
  );
  return { _tag: "Active", memberUserIds } satisfies MembershipAnswer;
});
