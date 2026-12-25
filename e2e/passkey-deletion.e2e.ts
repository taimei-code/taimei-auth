import { expect, type Page, test } from "@playwright/test";
import { declaredFailure, routeEndpoint } from "./contract-mock";
import {
  addVirtualAuthenticator,
  PASSKEY_EMAIL,
  passkeyItems,
  passkeyTitle,
  registerPasskeyButton,
  reseedFixture,
  signInWithMagicLink,
} from "./helpers";

test.beforeEach(() => reseedFixture("passkey"));

const openSecurityWithRegisteredPasskey = async (page: Page) => {
  await addVirtualAuthenticator(page);
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  await page.goto("/account/security");
  await registerPasskeyButton(page).click();
  await expect(passkeyItems(page)).toHaveCount(1);
};

const deleteButton = (page: Page) => passkeyItems(page).getByRole("button", { name: /削除/ });

const confirmDeletion = async (page: Page) => {
  await deleteButton(page).click();
  await page
    .getByRole("dialog", { name: "パスキーの削除" })
    .getByRole("button", { name: /削除/ })
    .click();
};

test("登録したパスキーの「削除」から確認の dialog で削除を選ぶと、その行が一覧から消える", async ({
  page,
}) => {
  await openSecurityWithRegisteredPasskey(page);

  await confirmDeletion(page);

  await expect(passkeyItems(page)).toHaveCount(0);
  await expect(page.getByText("パスキーを削除しました。")).toBeVisible();
  await expect(passkeyTitle(page)).toBeFocused();
});

test("削除が拒まれて確認の dialog が閉じると、行は残り、focus はその行の「削除」へ戻る", async ({
  page,
}) => {
  await openSecurityWithRegisteredPasskey(page);
  await routeEndpoint(page, "passkey.delete", (route) =>
    route.fulfill(declaredFailure("passkey.delete", "NotFound")),
  );

  await confirmDeletion(page);

  await expect(page.getByRole("dialog", { name: "パスキーの削除" })).toBeHidden();
  await expect(deleteButton(page)).toBeFocused();
});
