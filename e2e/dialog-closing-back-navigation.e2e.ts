import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  companySwitcher,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
} from "./helpers";

const PROFILE_URL = `${BASE_URL}/account`;
const ADDED_COMPANY = "e2e-co-switch-added";
const CLOSING_DIALOG_PART =
  "dialog [data-leave], [data-dialog-backdrop][data-ending-style], [role=dialog][data-ending-style]";
const CLOSE_ANIMATION_OUTLASTS_THE_TEST = `${CLOSING_DIALOG_PART} { transition-duration: 30s !important; }`;

test("事業所の追加が成功して dialog が閉じる animation の間に「戻る」で別の page へ移ると、枠の現在の事業所が追加した事業所になる", async ({
  page,
}) => {
  reseedFixture("switch");
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await expect(page).toHaveURL(PROFILE_URL);
  await page.getByRole("link", { name: "所属事業所" }).click();
  await page.addStyleTag({ content: CLOSE_ANIMATION_OUTLASTS_THE_TEST });
  await page.getByRole("button", { name: "事業所を追加" }).click();
  const dialog = page.getByRole("dialog", { name: "事業所を追加" });
  await expect(dialog).toHaveCSS("opacity", "1");
  await dialog.getByLabel("事業所名").fill(ADDED_COMPANY);
  await dialog.getByRole("button", { name: "作成する" }).click();
  await expect(page.locator(CLOSING_DIALOG_PART).first()).toBeAttached();

  await page.goBack();

  await expect(page).toHaveURL(PROFILE_URL);
  await expect(companySwitcher(page).locator("option:checked")).toHaveText(ADDED_COMPANY);
});
