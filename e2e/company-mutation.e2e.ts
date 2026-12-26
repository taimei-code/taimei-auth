import { expect, type Page, test } from "@playwright/test";
import {
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
  watchMainFrameNavigations,
} from "./helpers";

test.beforeEach(() => reseedFixture("switch"));

const companyRow = (page: Page, name: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: name });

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
