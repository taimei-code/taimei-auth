import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../client";
import { lockCompanyById } from "../repositories/company";
import {
  generateInvitationToken,
  listPendingInvitations,
  listPendingInvitationsToInvitee,
} from "../repositories/invitation";
import { invitation } from "../schema";
import { createSeed } from "../testing/seed";
import { runInTransaction } from "../transaction";

const seed = createSeed("inv-test-");

const pendingTo = (companyId: string, email: string) =>
  runInTransaction(async (tx) => {
    const locked = await lockCompanyById(tx, companyId);
    if (!locked) throw new Error("seed failed");
    return listPendingInvitationsToInvitee(locked, { email, role: "MEMBER" }, new Date());
  });

const invited = async (email: string) => {
  const inviter = await seed.seedUser("inviter");
  const companyId = await seed.seedCompany("main");
  await seed.seedInvitation({ companyId, email, role: "MEMBER", invitedByUserId: inviter.id });
  return companyId;
};

describe("invitation repository", () => {
  beforeEach(seed.cleanup);
  afterAll(seed.cleanup);

  test("招待の token は URL にそのまま置ける 32 文字", () => {
    expect(generateInvitationToken()).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  test("大文字を含む email で残る古い招待も、小文字の email の検索で見つかる", async () => {
    const companyId = await invited("inv-test-Upper@Example.com");

    expect(await pendingTo(companyId, "inv-test-upper@example.com")).toHaveLength(1);
  });

  test("未対応の招待の検索と一覧は、他の事業所の招待と他の email の招待を返さない", async () => {
    const companyId = await invited("inv-test-alice@example.com");
    const other = await seed.seedCompany("other");
    const now = new Date();

    expect(await pendingTo(other, "inv-test-alice@example.com")).toEqual([]);
    expect(await pendingTo(companyId, "inv-test-bob@example.com")).toEqual([]);
    expect(await listPendingInvitations(other, now)).toEqual([]);
  });

  test("未対応の招待の一覧は、DB に置いた順番によらず、招待した順に並ぶ", async () => {
    const inviter = await seed.seedUser("inviter");
    const companyId = await seed.seedCompany("main");
    const daysAgoInInsertOrder = [1, 3, 2];
    for (const daysAgo of daysAgoInInsertOrder) {
      const email = `inv-test-${daysAgo}-days-ago@example.com`;
      const { id } = await seed.seedInvitation({
        companyId,
        email,
        role: "MEMBER",
        invitedByUserId: inviter.id,
      });
      const createdAt = new Date(Date.now() - daysAgo * 86_400_000);
      await db.update(invitation).set({ createdAt }).where(eq(invitation.id, id));
    }

    const listed = await listPendingInvitations(companyId, new Date());

    expect(listed.map(({ email }) => email)).toEqual([
      "inv-test-3-days-ago@example.com",
      "inv-test-2-days-ago@example.com",
      "inv-test-1-days-ago@example.com",
    ]);
  });
});
