import { expect } from "bun:test";
import { Effect } from "effect";
import { authLayer, sessionOf } from "../membership/__tests__/test-layers";
import { consumerSessionOf } from "../membership/consumer-session";
import { MembershipRepo } from "../membership/ports";

const signedInAs = (prefix: string, userId: string) =>
  authLayer(() => sessionOf(userId, { id: `${prefix}s-${userId}` }));

export const companySeenByConsumer = (prefix: string, userId: string) =>
  consumerSessionOf(new Headers()).pipe(
    Effect.map(({ currentCompany }) => ({
      companyId: currentCompany?.companyId,
      role: currentCompany?.role,
    })),
    Effect.provide(signedInAs(prefix, userId)),
  );

export const expectConsumerSeesAnActiveCompanyAndItsRole = (prefix: string, userId: string) =>
  Effect.gen(function* () {
    const seen = yield* companySeenByConsumer(prefix, userId);
    const memberships = yield* MembershipRepo.use((repo) =>
      repo.findActiveMembershipsByUserId(userId),
    );
    const active = memberships.map((m) => m.companyId);
    if (active.length === 0) expect(seen.companyId).toBeUndefined();
    else expect(active).toContain(String(seen.companyId));
    const currentMembership = memberships.find((m) => m.companyId === seen.companyId);
    expect(seen.role).toBe(currentMembership?.role);
  });
