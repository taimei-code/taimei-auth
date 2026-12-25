import { expect, type Page, test } from "@playwright/test";
import {
  BASE_URL,
  expectDocumentRequestedFor,
  signInWithMagicLink,
  watchMainFrameDocumentRequests,
} from "./helpers";

const signedIn = async (page: Page) => {
  await signInWithMagicLink(page, "e2e-signin@example.com");
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
};

test("session の無い browser で /account/members を開くと、document を読み直して共通ログイン画面へ移り、ログイン後の戻り先は /account/members になる", async ({
  page,
}) => {
  const documents = watchMainFrameDocumentRequests(page);

  await page.goto("/account/members");

  await expect(page).toHaveURL(/\/auth\/\?service_name=accounts&redirect_url=/);
  expect(new URL(page.url()).searchParams.get("redirect_url")).toBe(`${BASE_URL}/account/members`);
  await expectDocumentRequestedFor(documents, "/auth/");
});

test("sidebar で移った後、browser の戻ると進むで画面が切り替わる", async ({ page }) => {
  await signedIn(page);
  await page.goto("/account");
  await page.getByRole("link", { name: "メンバー" }).click();
  await expect(page).toHaveURL(`${BASE_URL}/account/members`);

  await page.goBack();
  await expect(page).toHaveURL(`${BASE_URL}/account`);
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(`${BASE_URL}/account/members`);
  await expect(page.getByRole("region", { name: "メンバー一覧" })).toBeVisible();
});

test("sidebar でセッションと連携アカウントへ移ると、title と見出しが替わり、focus は押した link に残る", async ({
  page,
}) => {
  await signedIn(page);

  for (const name of ["セッション", "連携アカウント"]) {
    const link = page.getByRole("link", { name });
    await link.click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page).toHaveTitle(`${name} | taimei-auth`);
    await expect(link).toBeFocused();
  }
});
