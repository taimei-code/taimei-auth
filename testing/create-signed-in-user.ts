import { Effect } from "effect";
import { AuthApi } from "../src/auth-service";
import { addCompany } from "../src/company/create";
import { isActiveCompany } from "../src/company/policy";
import { CompanyRepo } from "../src/company/ports";
import { NotFound } from "../src/failures";
import { acceptInvitation } from "../src/invitation/accept";
import { createInvitation } from "../src/invitation/create";
import { switchCurrentCompany } from "../src/membership/current-company";
import { requireInvitationAccept, requireInvite } from "../src/membership/guard";
import type { Role } from "../src/membership/policy";
import { MembershipRepo } from "../src/membership/ports";
import { magicLinkUrlFor } from "./sent-links";
import type { SignedInUserRequest } from "./testing-contract";

const TEST_COMPANY_ORG_CODE = "CORPORATE";

type SignedInUserInput = typeof SignedInUserRequest.Type;

type TestUser = { id: string; email: string };

const testEmail = (purpose: "user" | "owner") =>
  `test-${purpose}-${crypto.randomUUID()}@example.com`;

const actorOf = (user: TestUser) => ({
  id: user.id,
  email: user.email,
  lastUsedCompanyId: null,
});

const joinByInvitation = Effect.fnUntraced(
  function* (invitee: TestUser, owner: TestUser, companyId: string, role: Role) {
    const invite = yield* requireInvite({
      actor: actorOf(owner),
      companyId,
      body: { email: invitee.email, role },
    });
    const { invitation } = yield* createInvitation(invite);
    const grant = yield* requireInvitationAccept({
      actor: actorOf(invitee),
      token: invitation.token,
    });
    if (grant.mode === "reused") return;
    yield* acceptInvitation(grant);
  },
  Effect.catchTag(
    ["Forbidden", "RateLimited", "NotFound", "EmailMismatch", "ExpiredOrUsed"],
    (failure) => Effect.die(failure),
  ),
);

const companyWithRole = Effect.fnUntraced(function* (
  user: TestUser,
  company: { name?: string; role: Role },
) {
  const name = company.name ?? "Test Company";
  if (company.role === "OWNER") {
    const created = yield* addCompany(user.id, { name, orgCode: TEST_COMPANY_ORG_CODE });
    return created.company.id;
  }
  const authApi = yield* AuthApi;
  const owner = yield* authApi.createUser({ email: testEmail("owner"), name: "Test Owner" });
  const created = yield* addCompany(owner.id, { name, orgCode: TEST_COMPANY_ORG_CODE });
  yield* joinByInvitation(user, owner, created.company.id, company.role);
  return created.company.id;
});

const oldestOwnerOfActiveCompany = Effect.fnUntraced(function* (companyId: string) {
  const company = yield* CompanyRepo.use((companies) => companies.findCompanyById(companyId));
  if (company === undefined || !isActiveCompany(company)) return yield* new NotFound();
  const members = yield* MembershipRepo.use((memberships) =>
    memberships.findMembersByCompanyId(companyId),
  );
  const owner = members.find((member) => member.role === "OWNER");
  if (owner === undefined) return yield* new NotFound();
  return { id: owner.userId, email: owner.userEmail };
});

const prepareMembership = Effect.fnUntraced(function* (
  company: SignedInUserInput["companies"][number],
) {
  if (company.companyId === undefined) {
    return (user: TestUser) => companyWithRole(user, company);
  }
  const { companyId, role } = company;
  const owner = yield* oldestOwnerOfActiveCompany(companyId);
  return (user: TestUser) =>
    joinByInvitation(user, owner, companyId, role).pipe(Effect.as(companyId));
});

export const createSignedInUser = Effect.fnUntraced(function* (input: SignedInUserInput) {
  const joins = yield* Effect.forEach(input.companies, prepareMembership);
  const authApi = yield* AuthApi;
  const email = testEmail("user");
  const user = yield* authApi.createUser({ email, name: input.name ?? "Test User" });

  const companyIds = yield* Effect.forEach(joins, (join) => join(user));
  const [current] = companyIds;
  if (current !== undefined) {
    yield* switchCurrentCompany({ userId: user.id, companyId: current }).pipe(
      Effect.catchTag("Forbidden", (forbidden) => Effect.die(forbidden)),
    );
  }

  const loginUrl = yield* magicLinkUrlFor(email, input.returnTo);
  return { userId: user.id, email, companyIds, loginUrl };
});
