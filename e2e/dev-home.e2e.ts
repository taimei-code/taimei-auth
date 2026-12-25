import { createTestingClient, DEV_HOME_PATH } from "@taimei-code/auth-client-non-production";
import { expect, type Page, test } from "@playwright/test";
import { routeOutsideContract } from "./contract-mock";
import { BASE_URL } from "./helpers";

const OWNER_EMAIL = "dev-owner@example.com";
const ADMIN_EMAIL = "dev-admin@example.com";
const SAME_SITE_OTHER_ORIGIN = "http://localhost:3999";

const signedInSection = (page: Page) => page.getByRole("region", { name: "ログイン中の利用者" });

const accountList = (page: Page) => page.getByRole("region", { name: "ログインする利用者を選ぶ" });

const accountButton = (page: Page, email: string) =>
  accountList(page).getByRole("button", { name: email, exact: true });

const signedInEmail = (page: Page, email: string) =>
  signedInSection(page).getByText(email, { exact: true });

const chooseOnDevHome = async (page: Page, email: string) => {
  await accountButton(page, email).click();
  await expect(signedInEmail(page, email)).toBeVisible();
  await expect(page).toHaveURL(`${BASE_URL}${DEV_HOME_PATH}`);
};

const signInAsNewUserInThisBrowser = async (page: Page) => {
  const { email, loginUrl } = await createTestingClient(BASE_URL).createSignedInUser({
    companies: [{ role: "OWNER" }],
    returnTo: `${BASE_URL}${DEV_HOME_PATH}`,
  });
  await page.goto(loginUrl);
  await expect(signedInEmail(page, email)).toBeVisible();
  return email;
};

const TRANSPARENT = "rgba(0, 0, 0, 0)";

const focusIsVisible = (page: Page) =>
  page.evaluate((transparent) => {
    if (!document.activeElement) return false;
    const style = getComputedStyle(document.activeElement);
    const outlineIsVisible = style.outlineStyle !== "none" && style.outlineColor !== transparent;
    return outlineIsVisible || style.boxShadow !== "none";
  }, TRANSPARENT);

const expectForbiddenFromOtherOrigin = async (page: Page, path: string) => {
  await routeOutsideContract(page, `${SAME_SITE_OTHER_ORIGIN}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<form method="post" action="${BASE_URL}${path}"></form><script>document.forms[0].submit()</script>`,
    }),
  );
  const responded = page.waitForResponse(`${BASE_URL}${path}`);
  await page.goto(`${SAME_SITE_OTHER_ORIGIN}/`);
  const response = await responded;

  expect(response.status()).toBe(403);
  expect(await response.text()).toBe('{"_tag":"Forbidden"}');
};

test("開発者ホームで、利用者を選んでログインし、ログイン中の利用者を確かめ、別の利用者に切り替え、ログアウトできる", async ({
  page,
}) => {
  await page.goto(DEV_HOME_PATH);
  await expect(signedInSection(page)).toContainText("ログインしていません");

  await chooseOnDevHome(page, OWNER_EMAIL);
  await chooseOnDevHome(page, ADMIN_EMAIL);
  await expect(page.getByRole("status")).toHaveText("開発用 ADMIN でログインしました");

  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(signedInSection(page)).toContainText("ログインしていません");
  await expect(page.getByRole("status")).toHaveText("ログアウトしました");
});

test("ログイン中に、auth ホストと same-site の別の origin の page が自動で送るログアウトの form は、session の cookie が届いても 403 になり、ログインしたままである", async ({
  page,
}) => {
  await page.goto(DEV_HOME_PATH);
  await chooseOnDevHome(page, OWNER_EMAIL);

  await expectForbiddenFromOtherOrigin(page, `${DEV_HOME_PATH}/sign-out`);

  await page.goto(DEV_HOME_PATH);
  await expect(signedInEmail(page, OWNER_EMAIL)).toBeVisible();
});

test("encode していない redirect_url の query で開いた開発者ホームでも、選ぶと開発者ホームに戻ってログインしたことを出す", async ({
  page,
}) => {
  const redirectUrl = `${BASE_URL}/account?q=a*b`;
  await page.goto(`${DEV_HOME_PATH}?service_name=accounts&redirect_url=${redirectUrl}`);

  await accountButton(page, ADMIN_EMAIL).click();

  await expect(page.getByRole("status")).toHaveText("開発用 ADMIN でログインしました");
  await expect(signedInEmail(page, ADMIN_EMAIL)).toBeVisible();
  await expect(page.getByRole("link", { name: "アプリケーションに戻る" })).toHaveAttribute(
    "href",
    redirectUrl,
  );
});

test("既存の画面と同じ CSS が当たり、書体は system の font で、上端の帯は primary の色である", async ({
  page,
}) => {
  await page.goto(DEV_HOME_PATH);

  const fontFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(fontFamily).toContain("system-ui");
  expect(fontFamily).not.toContain("Inter");
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgb(23, 23, 23)");
});

test("幅 390px では、長いメールの利用者がいても横に溢れない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsNewUserInThisBrowser(page);
  await signInAsNewUserInThisBrowser(page);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("キーボードで戻り先の link、利用者のボタンの順に移れ、focus が見える", async ({ page }) => {
  await page.goto(DEV_HOME_PATH);

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "アカウント管理画面を開く" })).toBeFocused();
  expect(await focusIsVisible(page)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(accountButton(page, OWNER_EMAIL)).toBeFocused();
  expect(await focusIsVisible(page)).toBe(true);
});
