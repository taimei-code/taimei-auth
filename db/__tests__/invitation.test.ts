import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  findActivePendingInvitation,
  generateInvitationToken,
  listPendingInvitations,
} from "../repositories/invitation";
import { createSeed } from "../testing/seed";

const seed = createSeed("inv-test-");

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

    expect(
      await findActivePendingInvitation(companyId, "inv-test-upper@example.com", new Date()),
    ).toBeDefined();
  });

  test("未対応の招待の検索と一覧は、他の事業所の招待と他の email の招待を返さない", async () => {
    const companyId = await invited("inv-test-alice@example.com");
    const other = await seed.seedCompany("other");
    const now = new Date();

    expect(
      await findActivePendingInvitation(other, "inv-test-alice@example.com", now),
    ).toBeUndefined();
    expect(
      await findActivePendingInvitation(companyId, "inv-test-bob@example.com", now),
    ).toBeUndefined();
    expect(await listPendingInvitations(other, now)).toEqual([]);
  });
});
