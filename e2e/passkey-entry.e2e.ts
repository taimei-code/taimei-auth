import { expect, type Page, test } from "@playwright/test";
import { routeEndpoint, routeOutsideContract } from "./contract-mock";
import {
  accountsSignInUrl,
  addVirtualAuthenticator,
  openSecurity,
  passkeySignInButton,
  registerPasskeyButton,
  removeWebAuthn,
} from "./helpers";

const openAfterLoadSettled = async (page: Page, url: string) => {
  await page.goto(url);
  await expect(page.getByRole("button", { name: /GitHub/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
};

test("パスキーに対応した browser では、auth ホストがパスキーのログインを公開していないと答えても、共通ログイン画面に「パスキーでログイン」が出る", async ({
  page,
}) => {
  await addVirtualAuthenticator(page);
  await routeOutsideContract(page, /\/api\/passkey\/sign-in\/availability$/, (route) =>
    route.fulfill({ json: { available: false } }),
  );

  await page.goto(accountsSignInUrl());

  await expect(passkeySignInButton(page)).toBeVisible();
});

test("パスキーに対応した browser では、一覧の応答が登録できないと答えても、セキュリティの画面のパスキーの行に「登録する」が出る", async ({
  page,
}) => {
  await addVirtualAuthenticator(page);
  await routeEndpoint(page, "passkey.list", (route) =>
    route.fulfill({ json: { passkeys: [], can_register: false } }),
  );

  await openSecurity(page);

  await expect(registerPasskeyButton(page)).toBeVisible();
});

test("PublicKeyCredential の無い browser では、共通ログイン画面に「パスキーでログイン」が出ない", async ({
  page,
}) => {
  await page.addInitScript(removeWebAuthn);

  await openAfterLoadSettled(page, accountsSignInUrl());

  expect(await passkeySignInButton(page).count()).toBe(0);
});

test("PublicKeyCredential の無い browser では、セキュリティの画面にパスキーの行は出るが「登録する」は出ない", async ({
  page,
}) => {
  await page.addInitScript(removeWebAuthn);

  await openSecurity(page);

  expect(await registerPasskeyButton(page).count()).toBe(0);
});

test("パスキーに対応した browser でも、共通サインアップ画面に「パスキーでログイン」が出ない", async ({
  page,
}) => {
  await addVirtualAuthenticator(page);

  await openAfterLoadSettled(page, accountsSignInUrl("/auth/signup"));

  expect(await passkeySignInButton(page).count()).toBe(0);
});
