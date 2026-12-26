import { expect } from "@playwright/test";
import {
  discardSession,
  expectDocumentRequestedFor,
  newEmail,
  newUser,
  signInNewUser,
  signInThroughMagicLinkForm,
  signInWithMagicLink,
  test,
  watchMainFrameDocumentRequests,
} from "./helpers";

test("既存 user の magic link sign-in は /account に到達し、ログアウトで sign-in 画面へ戻る", async ({
  page,
}) => {
  const { email } = await newUser();
  await signInThroughMagicLinkForm(page, email);

  await expect(page).toHaveURL(/\/account/);
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();

  const documents = watchMainFrameDocumentRequests(page);
  await page.getByRole("button", { name: "ログアウト" }).click();

  await expect(page).toHaveURL(/\/auth\//);
  await expect(page.getByRole("button", { name: "Magic Link を送信" })).toBeVisible();
  await expectDocumentRequestedFor(documents, "/auth/");
});

test("新規 user の sign-up は事業所登録に誘導され、作成後に /account へ到達する", async ({
  page,
}) => {
  await signInWithMagicLink(page, newEmail("newbie"));
  await expect(page.getByText("事業所を登録してください")).toBeVisible();
  const documents = watchMainFrameDocumentRequests(page);

  await page.getByLabel("事業所名").fill("e2e-co-newbie");
  await page.getByRole("button", { name: "事業所を作成" }).click();

  await expect(page).toHaveURL(/\/account/);
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();
  await expectDocumentRequestedFor(documents, "/account");
});

test("使用済み magic link の再クリックでは session を得られない", async ({ page }) => {
  const { loginUrl: usedLink } = await signInNewUser(page);
  await expect(page).toHaveURL(/\/account/);

  await discardSession(page);
  await page.goto(usedLink);

  await expect(page).toHaveURL(/\/auth\//);
  await expect(page.getByRole("button", { name: "Magic Link を送信" })).toBeVisible();
});
