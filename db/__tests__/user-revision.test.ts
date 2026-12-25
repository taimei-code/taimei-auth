import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../client";
import { account, user } from "../schema";

const userId = "test-revision-user";
const theUser = eq(user.id, userId);
const credential = "test-revision-account";
const oauth = "test-oauth-account";
const revision = async () => (await db.select().from(user).where(theUser))[0]?.revision;

const rename = (name: string) => db.update(user).set({ name }).where(theUser);
const changeEmail = (email: string) => db.update(user).set({ email }).where(theUser);
const insertAccount = (id: string, providerId: string, values: { password?: string } = {}) =>
  db.insert(account).values({ id, accountId: id, providerId, userId, ...values });

describe("user.revision DB trigger", () => {
  beforeEach(async () => {
    await db.delete(user).where(theUser);
    const email = "revision-test@example.com";
    await db.insert(user).values({ id: userId, name: "Initial", email, emailVerified: false });
    await insertAccount(credential, "credential", { password: "old-hash" });
    await insertAccount(oauth, "github");
  });

  afterAll(async () => {
    await db.delete(user).where(theUser);
  });

  test("作った user の revision は 0", async () => {
    expect(await revision()).toBe(0);
  });

  test.each<[string, number, () => PromiseLike<unknown>]>([
    ["name の変更", 1, () => rename("Changed")],
    ["email の変更", 1, () => changeEmail("changed@example.com")],
    ["同じ値への更新", 0, () => rename("Initial")],
    [
      "account の password の変更",
      1,
      () => db.update(account).set({ password: "new-hash" }).where(eq(account.id, credential)),
    ],
    [
      "OAuth の token の更新",
      0,
      () =>
        db
          .update(account)
          .set({ accessToken: "new-token", refreshToken: "new-refresh" })
          .where(eq(account.id, oauth)),
    ],
    ["account の追加", 0, () => insertAccount("test-insert-no-bump", "credential")],
    [
      "name と email の並行の更新",
      2,
      () => Promise.all([rename("concurrent"), changeEmail("concurrent@example.com")]),
    ],
  ])("%s で revision の増分は %i", async (_, delta, mutate) => {
    await mutate();

    expect(await revision()).toBe(delta);
  });
});
