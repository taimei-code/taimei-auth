import { expect, type Page, test } from "@playwright/test";
import {
  authEntryUrl,
  BASE_URL,
  enableMfaViaApi,
  MFA_EMAIL,
  mfaRow,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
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
      element.matches("a") && element.parentElement?.textContent !== element.textContent;
    const isHitArea = (element: Element) =>
      !(element instanceof HTMLLabelElement) || element.control?.matches("label input, .sr-only");
    return [...document.querySelectorAll("a[href], button, input, select, label")]
      .filter(isHitArea)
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
  await signInWithMagicLink(page, SWITCH_EMAIL);
  for (const path of ACCOUNT_PATHS) {
    await page.goto(`${BASE_URL}${path}`);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("読み込み中…")).toHaveCount(0);
    expect.soft(await smallTargets(page, minimum), path).toEqual([]);
  }
  await page.goto(`${BASE_URL}/account/companies`);
  await page.getByRole("button", { name: "事業所を追加" }).click();
  const adding = page.getByRole("dialog", { name: "事業所を追加" });
  await expect(adding).toHaveCSS("opacity", "1");
  expect.soft(await smallTargets(page, minimum), "事業所の追加の dialog").toEqual([]);
  await page.context().clearCookies();
  await signInWithMagicLink(page, MFA_EMAIL);
  await enableMfaViaApi(page);
  await page.goto(`${BASE_URL}/account/security`);
  await mfaRow(page).getByRole("button", { name: "無効にする" }).click();
  const dialog = page.getByRole("dialog", { name: "多要素認証 (MFA) を無効にする" });
  await expect(dialog).toHaveCSS("opacity", "1");
  expect.soft(await smallTargets(page, minimum), "MFA の無効化の dialog").toEqual([]);
};

test.beforeEach(() => {
  reseedFixture("mfa");
  reseedFixture("switch");
});

test("ログイン・登録・アカウント管理の各画面と dialog の操作対象は、24px 四方以上ある", async ({
  page,
}) => {
  await visitEveryPage(page, FINE_POINTER_MINIMUM);
});

test.describe("指で操作する端末", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 800 } });

  test("ログイン・登録・アカウント管理の各画面と dialog の操作対象は、44px 四方以上ある", async ({
    page,
  }) => {
    await visitEveryPage(page, COARSE_POINTER_MINIMUM);
  });
});

test("背の低い画面でも、dialog は画面に収まり、中を scroll して下の操作に届く", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 300 });
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto(`${BASE_URL}/account/companies`);
  await page.getByRole("button", { name: "事業所を追加" }).click();
  const adding = page.getByRole("dialog", { name: "事業所を追加" });
  await expect(adding).toHaveCSS("opacity", "1");

  await expect(adding).toBeInViewport({ ratio: 1 });
  const submit = adding.getByRole("button", { name: "作成する" });
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ ratio: 1 });
});
