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

const countSettledGets = () => {
  const credentials = navigator.credentials;
  const get = credentials.get.bind(credentials);
  const state = { settled: 0 };
  Object.assign(window, { __settledGets: state });
  credentials.get = (options) =>
    get(options).finally(() => {
      state.settled += 1;
    });
};

const settledGets = (page: Page): Promise<number> =>
  page.evaluate(() => window.__settledGets.settled);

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

test("browser の確認の dialog を取り消すと、誤りは出ず、続けてパスキーでログインできる", async ({
  page,
}) => {
  await page.addInitScript(countSettledGets);
  const authenticator = await addVirtualAuthenticator(page);
  await registerPasskeyAndSignOut(page);
  await page.goto(accountsSignInUrl());
  await authenticator.refuseUser();

  await passkeySignInButton(page).click();
  await expect.poll(() => settledGets(page)).toBe(1);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.getByRole("alert").count()).toBe(0);

  await authenticator.verifyUser();
  await passkeySignInButton(page).click();
  await expect(page).toHaveURL(ACCOUNT_SESSIONS_URL);
});
