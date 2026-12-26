import { expect, type Page, test } from "@playwright/test";
import {
  companySwitcher,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
  watchMainFrameNavigations,
} from "./helpers";

test.beforeEach(() => reseedFixture("switch"));

const companyRow = (page: Page, name: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: name });

test("事業所を追加すると、再読み込みなしで事業所一覧に載り、現在の事業所になる", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/companies");
  await expect(companyRow(page, "e2e-co-switch-a")).toBeVisible();
  const navigations = watchMainFrameNavigations(page);

  await page.getByRole("button", { name: "事業所を追加" }).click();
  const dialog = page.getByRole("dialog", { name: "事業所を追加" });
  await dialog.getByLabel("事業所名").fill("e2e-co-switch-added");
  await dialog.getByRole("button", { name: "作成する" }).click();

  await expect(
    page.getByText("「e2e-co-switch-added」を作成し、現在の事業所に切り替えました。"),
  ).toBeVisible();
  await expect(companySwitcher(page).locator("option:checked")).toHaveText("e2e-co-switch-added");
  await expect(companyRow(page, "e2e-co-switch-added")).toBeVisible();
  expect(navigations.count()).toBe(0);
});

test("事業所設定は切替で入力欄を入れ直し、保存すると再読み込みなしで新しい名前になる", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/company-settings");
  const nameInput = page.getByLabel("事業所名");
  await expect(nameInput).toHaveValue("e2e-co-switch-a");

  await companySwitcher(page).selectOption({ label: "e2e-co-switch-b" });
  await expect(nameInput).toHaveValue("e2e-co-switch-b");
  const navigations = watchMainFrameNavigations(page);

  await nameInput.fill("e2e-co-switch-b-renamed");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("事業所情報を更新しました。")).toBeVisible();
  await expect(companySwitcher(page).locator("option:checked")).toHaveText(
    "e2e-co-switch-b-renamed",
  );
  await expect(nameInput).toHaveValue("e2e-co-switch-b-renamed");
  expect(navigations.count()).toBe(0);
});

test("唯一のオーナーがキーボードで「抜ける」を押して拒まれると、focus は同じ場所の「オーナーを委譲」にあり、dialog を Esc で閉じるとそこへ戻り、委譲した後は再読み込みなしで抜けられる", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/companies");
  const rowA = companyRow(page, "e2e-co-switch-a");
  const transfer = rowA.getByRole("button", { name: "オーナーを委譲" });
  const dialog = page.getByRole("dialog", { name: "オーナーを委譲" });
  await expect(rowA.getByRole("button", { name: "抜ける" })).toBeEnabled();
  const navigations = watchMainFrameNavigations(page);

  await rowA.getByRole("button", { name: "抜ける" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText(
    "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。",
  );
  await expect(transfer).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("listitem").filter({ hasText: "E2E SwitchAMate" })).toBeVisible();
  await expect(dialog.getByText("E2E Switch", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(transfer).toBeFocused();

  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "委譲" }).click();
  await expect(page.getByText("E2E SwitchAMate にオーナーを委譲しました。")).toBeVisible();
  await expect(rowA.getByText(/^管理者 ・/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "所属事業所", exact: true })).toBeFocused();

  await rowA.getByRole("button", { name: "抜ける" }).click();
  await expect(page.getByText("「e2e-co-switch-a」から抜けました。")).toBeVisible();
  await expect(rowA).toHaveCount(0);
  expect(navigations.count()).toBe(0);
});
