import { afterAll, beforeEach, expect, test } from "bun:test";
import {
  generateCompanyId,
  lockCompanyById,
  softDeleteCompany,
  updateCompany,
} from "../repositories/company";
import { generateInvitationId } from "../repositories/invitation";
import { generateMembershipId } from "../repositories/membership";
import { readCompany } from "../testing/read";
import { createSeed } from "../testing/seed";
import { runInTransaction } from "../transaction";

const seed = createSeed("company-test-");
beforeEach(seed.cleanup);
afterAll(seed.cleanup);

test.each([
  ["cmp", generateCompanyId],
  ["mbr", generateMembershipId],
  ["inv", generateInvitationId],
])("%s の id は、接頭辞の後に URL に使える 24 文字が続く", (prefix, generate) => {
  expect(generate()).toMatch(new RegExp(`^${prefix}_[A-Za-z0-9_-]{24}$`));
});

test("削除済みの事業所には、更新も 2 回目の削除も当たらない (読んだ後に別の要求が削除しても、上書きしない)", async () => {
  const id = await seed.seedCompany("deleted");
  await seed.markCompanyDeleted(id);
  const deleted = await readCompany(id);

  await runInTransaction(async (tx) => {
    const locked = await lockCompanyById(tx, id);
    if (!locked) throw new Error("seed failed");
    expect(await updateCompany(locked, { name: "renamed", orgCode: "CORPORATE" })).toBeUndefined();
    expect(await softDeleteCompany(locked)).toBeUndefined();
  });

  expect(await readCompany(id)).toEqual(deleted);
});
