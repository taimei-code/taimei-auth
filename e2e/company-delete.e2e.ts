import { expect, test } from "@playwright/test";
import { declaredFailure, routeEndpoint } from "./contract-mock";
import {
  expectDocumentRequestedFor,
  expectPageScrollLocked,
  expectSignInLanding,
  noticeText,
  reseedFixture,
  signInWithMagicLink,
  watchMainFrameDocumentRequests,
} from "./helpers";

test("最後の事業所削除はアカウントごと削除され、共通ログイン画面に着地する", async ({ page }) => {
  reseedFixture("delete");
  await signInWithMagicLink(page, "e2e-delete@example.com");
  await expect(page).toHaveURL(/\/account/);

  await page.goto("/account/company-settings");
  await page.getByRole("button", { name: "削除する" }).click();
  const dialog = page.getByRole("dialog", { name: "事業所削除の確認" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("これは最後の所属事業所です")).toBeVisible();
  const documents = watchMainFrameDocumentRequests(page);
  await dialog.getByRole("button", { name: "削除する" }).click();

  await expectSignInLanding(page);
  await expectDocumentRequestedFor(documents, "/auth");
});

test("キーボードだけで削除の確認を開いて Esc で閉じると focus は「削除する」へ戻り、拒まれて閉じた後も同じ所にある", async ({
  page,
}) => {
  reseedFixture("delete-multi");
  await signInWithMagicLink(page, "e2e-delete-multi@example.com");
  await expect(page).toHaveURL(/\/account/);
  await page.goto("/account/company-settings");
  const opener = page.getByRole("main").getByRole("button", { name: "削除する" });
  const dialog = page.getByRole("dialog", { name: "事業所削除の確認" });

  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await routeEndpoint(page, "company.delete", (route) =>
    route.fulfill(declaredFailure("company.delete", "Forbidden")),
  );
  await page.keyboard.press("Enter");
  const confirm = dialog.getByRole("button", { name: "削除する" });
  await expect(confirm).toBeVisible();
  await confirm.focus();
  await page.keyboard.press("Enter");
  await expect(
    noticeText(page, "この事業所を削除する権限がないか、既に削除されています。"),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

const DELETED_COMPANY = "e2e-co-delete-multi-current";

test("所属が残る事業所削除は一覧へ遷移し、遷移先で成功トーストが出る", async ({ page }) => {
  reseedFixture("delete-multi");
  await signInWithMagicLink(page, "e2e-delete-multi@example.com");
  await expect(page).toHaveURL(/\/account/);

  await page.goto("/account/company-settings");
  await expect(page.getByLabel("事業所名")).toHaveValue(DELETED_COMPANY);

  await page.getByRole("button", { name: "削除する" }).click();
  const dialog = page.getByRole("dialog", { name: "事業所削除の確認" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "削除する" }).click();

  await expect(page).toHaveURL(/\/account\/companies/);
  await expect(page.getByText(`「${DELETED_COMPANY}」を削除しました。`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "所属事業所", exact: true })).toBeFocused();

  const main = page.getByRole("main");
  await expect(
    main.getByRole("listitem").filter({ hasText: "e2e-co-delete-multi-other" }),
  ).toBeVisible();
  await expect(main.getByText(DELETED_COMPANY)).toHaveCount(0);

  await expectPageScrollLocked(page, false);
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveCount(1);
});
