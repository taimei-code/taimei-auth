import { expect, type Page, test } from "@playwright/test";
import {
  ACCOUNT_SESSIONS_URL,
  accountsSignInUrl,
  addVirtualAuthenticator,
  expectDocumentRequestedFor,
  PASSKEY_EMAIL,
  passkeyItems,
  passkeySignInButton,
  registerPasskeyButton,
  reseedFixture,
  signInWithMagicLink,
  watchMainFrameDocumentRequests,
} from "./helpers";

const registerPasskeyAndSignOut = async (page: Page) => {
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  await page.goto("/account/security");
  await registerPasskeyButton(page).click();
  await expect(passkeyItems(page)).toHaveCount(1);
  await page.context().clearCookies();
};

test.beforeEach(() => reseedFixture("passkey"));

test("パスキーを登録した user は、共通ログイン画面でメールアドレスを入れずにパスキーでログインし、受けた redirect_url へ移る", async ({
  page,
}) => {
  await addVirtualAuthenticator(page);
  await registerPasskeyAndSignOut(page);
  await page.goto(accountsSignInUrl());
  const documents = watchMainFrameDocumentRequests(page);

  await passkeySignInButton(page).click();

  await expect(page).toHaveURL(ACCOUNT_SESSIONS_URL);
  await expectDocumentRequestedFor(documents, new URL(ACCOUNT_SESSIONS_URL).pathname);
});
