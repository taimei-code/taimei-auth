import { expect, type Page, test } from "@playwright/test";
import {
  authEntryUrl,
  BASE_URL,
  enableMfaViaApi,
  MFA_EMAIL,
  mfaRow,
  reseedFixture,
  signInWithMagicLink,
} from "./helpers";

const FINE_POINTER_MINIMUM = 24;
const COARSE_POINTER_MINIMUM = 44;

const ACCOUNT_PATHS = [
  "/account",
  "/account/security",
  "/account/sessions",
  "/account/connections",
  "/account/companies",
  "/account/members",
  "/account/company-settings",
];

const smallTargets = (page: Page, minimum: number) =>
  page.evaluate((least) => {
    const isInSentence = (element: Element) =>
      element.matches("a") && getComputedStyle(element).display === "inline";
    return [...document.querySelectorAll("a[href], button, input, select, label:has(input)")]
      .filter((element) => element.checkVisibility() && !element.matches(".sr-only, [aria-hidden]"))
      .filter((element) => !isInSentence(element) && !element.matches("label input"))
      .map((element) => {
        const { width, height } = element.getBoundingClientRect();
        const name = element.getAttribute("aria-label") ?? element.textContent ?? "";
        return { name: `${element.tagName} ${name.trim()}`, width, height };
      })
      .filter(({ width, height }) => Math.min(width, height) + 0.01 < least);
  }, minimum);

const visitEveryPage = async (page: Page, minimum: number) => {
  for (const url of [
    authEntryUrl(),
    `${BASE_URL}/auth/signup?service_name=accounts&redirect_url=${encodeURIComponent(`${BASE_URL}/account`)}`,
  ]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect.soft(await smallTargets(page, minimum), url).toEqual([]);
  }
  await signInWithMagicLink(page, MFA_EMAIL);
  await enableMfaViaApi(page);
  for (const path of ACCOUNT_PATHS) {
    await page.goto(`${BASE_URL}${path}`);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("読み込み中…")).toHaveCount(0);
    expect.soft(await smallTargets(page, minimum), path).toEqual([]);
  }
  await page.goto(`${BASE_URL}/account/security`);
  await mfaRow(page).getByRole("button", { name: "無効にする" }).click();
  const dialog = page.getByRole("dialog", { name: "多要素認証 (MFA) を無効にする" });
  await expect(dialog).toHaveCSS("opacity", "1");
  expect.soft(await smallTargets(page, minimum), "MFA の無効化の dialog").toEqual([]);
};

test.beforeEach(() => reseedFixture("mfa"));

test("操作対象は、どの画面でも 24px 四方以上ある", async ({ page }) => {
  await visitEveryPage(page, FINE_POINTER_MINIMUM);
});

test.describe("指で操作する端末", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 800 } });

  test("操作対象は、どの画面でも 44px 四方以上ある", async ({ page }) => {
    await visitEveryPage(page, COARSE_POINTER_MINIMUM);
  });
});
