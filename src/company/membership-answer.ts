import type { MembershipAnswer } from "@taimei-code/auth-client/consumer-api";
import { Effect } from "effect";
import type { DbError } from "../errors";
import { MembershipRepo } from "../membership/ports";
import { isActiveCompany } from "./policy";

export const membershipAnswerOf = Effect.fnUntraced(function* (
  companyId: string,
  userIds: readonly string[],
): Effect.fn.Return<MembershipAnswer, DbError, MembershipRepo> {
  const seen = yield* MembershipRepo.use((repo) =>
    repo.findMembershipsSeenWithCompany(companyId, userIds),
  );
  if (seen === undefined) return { _tag: "NotFound" };
  if (!isActiveCompany(seen)) return { _tag: "Deleted" };
  return { _tag: "Active", memberUserIds: seen.memberUserIds };
});
