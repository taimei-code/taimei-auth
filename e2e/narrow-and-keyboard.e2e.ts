import { expect, type Page, test } from "@playwright/test";
import { holdRequest, routeEndpoint } from "./contract-mock";
import {
  BASE_URL,
  companySwitcher,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
} from "./helpers";

const PAGES = [
  ["プロフィール", "/account"],
  ["セキュリティ", "/account/security"],
  ["セッション", "/account/sessions"],
  ["連携アカウント", "/account/connections"],
  ["所属事業所", "/account/companies"],
  ["メンバー", "/account/members"],
  ["事業所設定", "/account/company-settings"],
] as const;

const titleOf = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });

const openLoaded = async (page: Page, path: string) => {
  await page.goto(`${BASE_URL}${path}`);
  await expect(titleOf(page)).toBeVisible();
  await expect(page.getByText("読み込み中…")).toHaveCount(0);
};

const outsideViewport = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = [
      ...document.querySelectorAll("a, button, input, select, label, p, h1, h2, span"),
    ]
      .filter((element) => element.checkVisibility() && element.closest(".sr-only") === null)
      .filter((element) => {
        const { left, right } = element.getBoundingClientRect();
        return left < 0 || right > width + 0.5;
      })
      .map((element) => `${element.tagName} ${(element.textContent ?? "").trim().slice(0, 30)}`);
    return { scrollsBy: document.documentElement.scrollWidth - width, clipped };
  });

test.beforeEach(() => reseedFixture("switch"));

test("幅 320px で、アカウント管理画面のどの画面も横に scroll せず、文字も操作対象もはみ出さない", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signInWithMagicLink(page, SWITCH_EMAIL);
  for (const [, path] of PAGES) {
    await openLoaded(page, path);
    expect.soft(await outsideViewport(page), path).toEqual({ scrollsBy: 0, clipped: [] });
  }
});

test("幅 320px で、区切りの無い長い事業所名があっても横に scroll しない", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signInWithMagicLink(page, SWITCH_EMAIL);
  const company = {
    id: "membership-long",
    company_id: "co-long",
    company_name: "x".repeat(100),
    company_org_code: "CORPORATE",
    role: "OWNER",
    joined_at: "2026-01-01T00:00:00.000Z",
  };
  await routeEndpoint(page, "account.memberships", (route) =>
    route.fulfill({ json: { current_company_id: "co-long", memberships: [company] } }),
  );
  for (const path of ["/account", "/account/companies", "/account/company-settings"]) {
    await openLoaded(page, path);
    expect.soft((await outsideViewport(page)).scrollsBy, path).toBe(0);
  }
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("dialog", { name: "事業所削除の確認" })).toHaveCSS("opacity", "1");
  expect(await outsideViewport(page)).toEqual({ scrollsBy: 0, clipped: [] });
});

test("開いて最初の Tab で「本文へ移動」に届き、Enter で本文の見出しへ focus が移る", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await openLoaded(page, "/account/members");
  const skip = page.getByRole("button", { name: "本文へ移動" });

  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");

  await expect(titleOf(page)).toBeFocused();
  await expect(page).toHaveURL(`${BASE_URL}/account/members`);
});

test("sidebar の link と「戻る」で画面が変わると、title が替わり、新しい画面の見出しへ focus が移る", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await openLoaded(page, "/account/company-settings");
  for (const [name] of PAGES) {
    await page.getByRole("link", { name }).click();
    await expect(titleOf(page)).toHaveText(name);
    await expect(titleOf(page)).toBeFocused();
    await expect(page).toHaveTitle(`${name} | taimei-auth`);
  }

  await page.goBack();
  await expect(titleOf(page)).toHaveText("メンバー");
  await expect(titleOf(page)).toBeFocused();
});

test("背の低い狭い画面でも、メニューから移った画面の見出しが見える所に来る", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await openLoaded(page, "/account");

  await page.getByRole("link", { name: "セッション" }).click();

  await expect(titleOf(page)).toHaveText("セッション");
  await expect(titleOf(page)).toBeFocused();
  await expect(titleOf(page)).toBeInViewport();
});

test("移った後に事業所の読み直しで画面が作り直されても、focus は見出しに残る", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await openLoaded(page, "/account");
  const refresh = await holdRequest(page, "account.memberships");
  await companySwitcher(page).selectOption({ label: "e2e-co-switch-b" });
  await expect.poll(refresh.sentCount).toBe(1);
  await page.getByRole("link", { name: "メンバー" }).click();
  await expect(titleOf(page)).toBeFocused();

  refresh.release();

  await expect(companySwitcher(page).locator("option:checked")).toHaveText("e2e-co-switch-b");
  await expect(
    page.getByRole("listitem").filter({ hasText: "e2e-switch-b-mate@example.com" }),
  ).toBeVisible();
  await expect(titleOf(page)).toBeFocused();
});

test("所属事業所とメンバーの一覧は ul と li で、行のボタンの名前は行ごとに違う", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await openLoaded(page, "/account/companies");
  const leaving = page
    .getByRole("main")
    .getByRole("listitem")
    .getByRole("button", { name: /抜ける$/ });
  await expect(leaving).toHaveCount(2);
  const names = await leaving.evaluateAll((buttons) => buttons.map((each) => each.textContent));
  expect(new Set(names).size).toBe(2);

  await openLoaded(page, "/account/members");
  await expect(
    page
      .getByRole("main")
      .getByRole("listitem")
      .getByRole("button", {
        name: /^E2E SwitchAMate \(e2e-switch-a-mate@example\.com\) を\s?削除$/,
      }),
  ).toBeVisible();
});
