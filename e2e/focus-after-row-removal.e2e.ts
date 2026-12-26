import { expect, type Page } from "@playwright/test";
import { holdRequest } from "./contract-mock";
import { newEmail, newUser, noticeText, signInNewUser, test } from "./helpers";

const pageTitle = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

const focusRestorationPasses = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));

const invited = async (page: Page) => {
  await signInNewUser(page);
  await page.goto("/account/members");
  const email = newEmail("invitee");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "招待する" }).click();
  return page.getByRole("button", { name: `${email} への招待を 取消` });
};

test("招待を取り消して行が消えると、focus は画面の見出しへ移る", async ({ page }) => {
  const revoke = await invited(page);
  await revoke.focus();
  await page.keyboard.press("Enter");
  await expect(noticeText(page, "招待を取り消しました。")).toBeVisible();
  await expect(revoke).toHaveCount(0);
  await expect(pageTitle(page, "メンバー")).toBeFocused();
});

test("招待を取り消す間に focus をほかの欄へ移していたら、行が消えても動かさない", async ({
  page,
}) => {
  const revoke = await invited(page);
  const held = await holdRequest(page, "invitation.revoke");
  await revoke.click();
  await expect.poll(held.sentCount).toBe(1);
  const email = page.getByLabel("メールアドレス");
  await email.focus();
  held.release();
  await expect(revoke).toHaveCount(0);
  await expect(noticeText(page, "招待を取り消しました。")).toBeVisible();
  await focusRestorationPasses(page);
  await expect(email).toBeFocused();
});

test("現在でない事業所から抜けて行が消えると、focus は画面の見出しへ移る", async ({ page }) => {
  const owner = await newUser({ companies: [{ name: "e2e-focus-other", role: "OWNER" }] });
  const [other] = owner.companyIds;
  if (other === undefined) throw new Error("事業所が無い");
  const member = await newUser({
    companies: [
      { name: "e2e-focus-own", role: "OWNER" },
      { companyId: other, role: "MEMBER" },
    ],
  });
  await page.goto(member.loginUrl);
  await page.goto("/account/companies");
  const leave = page.getByRole("button", { name: "「e2e-focus-other」から 抜ける" });
  await expect(page.getByRole("button", { name: "「e2e-focus-other」に 切替" })).toBeVisible();
  await expect(leave).toBeEnabled();
  await leave.focus();
  await page.keyboard.press("Enter");
  await expect(noticeText(page, "「e2e-focus-other」から抜けました。")).toBeVisible();
  await expect(leave).toHaveCount(0);
  await expect(pageTitle(page, "所属事業所")).toBeFocused();
});

test("Enter で招待を送った後、行が消えていないので、focus を見出しへ移さない", async ({ page }) => {
  await signInNewUser(page);
  await page.goto("/account/members");
  await page.getByLabel("メールアドレス").fill(newEmail("invitee"));
  await page.keyboard.press("Enter");
  await expect(noticeText(page, "招待を送信しました。")).toBeVisible();
  await focusRestorationPasses(page);
  await expect(pageTitle(page, "メンバー")).not.toBeFocused();
});
