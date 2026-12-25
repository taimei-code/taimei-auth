import {
  deleteAuditByUserIds,
  deleteCompaniesByNames,
  deleteInvitationByToken,
  deleteUsersByIds,
} from "@/db/testing/cleanup";
import { requireLocalDatabase } from "@/db/testing/local-database";
import {
  readCompanyIdsByName,
  readUserIdsByEmailPrefix,
  readUserIdsByEmails,
} from "@/db/testing/read";
import { createSeed, ids, type SeedInvitationOptions } from "@/db/testing/seed";
import type { ConsumableFixture } from "./fixture-names";

requireLocalDatabase(process.env.DATABASE_URL);

type Role = SeedInvitationOptions["role"] | null;

type FixtureSpec = {
  companies: string[];
  users: Record<string, [name: string, ...rolePerCompany: Role[]]>;
  companiesCreatedBySpecs?: string[];
};

const E2E_PREFIX = "e2e-";
const fixtureIds = ids(E2E_PREFIX);
const seed = createSeed(E2E_PREFIX);

async function removeUsers(suffixes: string[]): Promise<void> {
  const existing = await readUserIdsByEmails(suffixes.map(fixtureIds.email));
  const userIds = [...new Set([...existing, ...suffixes.map(fixtureIds.userId)])];
  await deleteAuditByUserIds(userIds);
  await deleteUsersByIds(userIds);
}

async function ensureFixture(spec: FixtureSpec): Promise<void> {
  const { companies, users, companiesCreatedBySpecs = [] } = spec;
  await removeUsers(Object.keys(users));
  await deleteCompaniesByNames(
    [...companies, ...companiesCreatedBySpecs].map(fixtureIds.companyName),
  );
  const companyIds: string[] = [];
  for (const company of companies) companyIds.push(await seed.seedCompany(company));
  for (const [suffix, [name, ...rolePerCompany]] of Object.entries(users)) {
    const memberships = rolePerCompany.flatMap((role, index) =>
      role === null ? [] : [{ role, companyId: companyIds[index] }],
    );
    const user = await seed.seedUser(suffix, {
      name,
      lastUsedCompanyId: memberships[0]?.companyId,
    });
    for (const { companyId, role } of memberships) {
      await seed.seedMembership(user.id, companyId, role);
    }
  }
}

const INVITATION_TOKEN = "e2e-invitation-token";

async function ensureInvitationFixture(): Promise<void> {
  const [companyId] = await readCompanyIdsByName(fixtureIds.companyName("main"));
  if (companyId === undefined) {
    throw new Error("main の事業所が無い。全体の seed (bun run e2e/seed.ts) を先に実行する");
  }
  await removeUsers(["invitee"]);
  await deleteInvitationByToken(INVITATION_TOKEN);
  await seed.seedInvitation({
    companyId,
    email: fixtureIds.email("invitee"),
    role: "MEMBER",
    token: INVITATION_TOKEN,
    invitedByUserId: fixtureIds.userId("signin"),
  });
}

const SOLE_OWNER_FIXTURES = {
  main: ["signin", "E2E SignIn"],
  danger: ["danger", "E2E Danger"],
  delete: ["delete", "E2E Delete"],
  mfa: ["mfa", "E2E Mfa"],
  passkey: ["passkey", "E2E Passkey"],
} as const;

const ensureSoleOwner = (company: keyof typeof SOLE_OWNER_FIXTURES) => {
  const [suffix, name] = SOLE_OWNER_FIXTURES[company];
  return ensureFixture({ companies: [company], users: { [suffix]: [name, "OWNER"] } });
};

export const consumableFixtures: Record<ConsumableFixture, () => Promise<void>> = {
  delete: () => ensureSoleOwner("delete"),
  withdraw: () =>
    ensureFixture({
      companies: ["withdraw"],
      users: {
        withdraw: ["E2E Withdraw", "OWNER"],
        "withdraw-co-owner": ["E2E WithdrawCoOwner", "OWNER"],
      },
    }),
  "delete-multi": () =>
    ensureFixture({
      companies: ["delete-multi-current", "delete-multi-other"],
      users: { "delete-multi": ["E2E DeleteMulti", "OWNER", "OWNER"] },
    }),
  invitation: ensureInvitationFixture,
  mfa: () => ensureSoleOwner("mfa"),
  passkey: () => ensureSoleOwner("passkey"),
  switch: () =>
    ensureFixture({
      companies: ["switch-a", "switch-b"],
      users: {
        switch: ["E2E Switch", "OWNER", "OWNER"],
        "switch-a-mate": ["E2E SwitchAMate", "MEMBER"],
        "switch-b-mate": ["E2E SwitchBMate", null, "MEMBER"],
      },
      companiesCreatedBySpecs: ["switch-added", "switch-b-renamed"],
    }),
};

export async function resetAllFixtures(): Promise<void> {
  const staleIds = await readUserIdsByEmailPrefix(E2E_PREFIX);
  await deleteAuditByUserIds(staleIds);
  await deleteUsersByIds(staleIds);
  await seed.cleanup();

  await ensureSoleOwner("main");
  await ensureSoleOwner("danger");
  for (const ensureConsumable of Object.values(consumableFixtures)) await ensureConsumable();
}
