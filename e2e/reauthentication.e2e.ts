import { expect, type Page, test } from "@playwright/test";
import {
  addVirtualAuthenticator,
  BASE_URL,
  enableMfaViaApi,
  fieldOf,
  MFA_EMAIL,
  PASSKEY_EMAIL,
  passkeyItems,
  passMfaChallenge,
  registerPasskeyButton,
  reseedFixture,
  sendMagicLinkFromForm,
  signInWithMagicLink,
  stringFieldOf,
} from "./helpers";

const SIGN_IN_EMAIL = "e2e-signin@example.com";
const RETURN_TO = `${BASE_URL}/account/security`;

test.describe.configure({ timeout: 90_000 });

const reauthenticationUrl = (redirectUrl: string = RETURN_TO) => {
  const url = new URL("/auth/reauthenticate", BASE_URL);
  url.searchParams.set("redirect_url", redirectUrl);
  return url.toString();
};

const sessionIdOf = async (page: Page): Promise<string> => {
  const response = await page.request.get("/api/auth/get-session");
  const session = fieldOf(await response.json(), "session");
  if (session === undefined || session === null) throw new Error("session が無い");
  return stringFieldOf(session, "id");
};

const signedIn = async (page: Page, email: string): Promise<string> => {
  await signInWithMagicLink(page, email);
  await expect(page).toHaveURL(/\/account/);
  return sessionIdOf(page);
};

const signInAgainWithMagicLink = async (page: Page, email: string) => {
  await page.goto(reauthenticationUrl());
  await page.goto(await sendMagicLinkFromForm(page, email));
};

test("ログイン済みの user が再認証の入口を開くと、元の画面へ戻されずにログインの手段が出る", async ({
  page,
}) => {
  await signedIn(page, SIGN_IN_EMAIL);

  await page.goto(reauthenticationUrl());

  await expect(page.getByRole("button", { name: "Magic Link を送信" })).toBeVisible();
  await expect(page.getByRole("button", { name: "GitHub でログイン" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/auth/reauthenticate");
});

test("MFA を有効にしていない user が Magic Link でログインし直すと、新しい session で指定した画面へ戻り、前の session も使える", async ({
  page,
  request,
}) => {
  const sessionBefore = await signedIn(page, SIGN_IN_EMAIL);
  const cookieHeaderBefore = (await page.context().cookies())
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");

  await signInAgainWithMagicLink(page, SIGN_IN_EMAIL);

  await expect(page).toHaveURL(RETURN_TO);
  expect(await sessionIdOf(page)).not.toBe(sessionBefore);
  const previous = await request.get("/api/auth/get-session", {
    headers: { cookie: cookieHeaderBefore },
  });
  expect(await previous.json()).toMatchObject({ session: { id: sessionBefore } });
});

test("MFA を有効にした user は、MFA チャレンジを通ってから指定した画面へ戻る", async ({ page }) => {
  reseedFixture("mfa");
  await signedIn(page, MFA_EMAIL);
  const { secret } = await enableMfaViaApi(page);

  await signInAgainWithMagicLink(page, MFA_EMAIL);
  await passMfaChallenge(page, secret);

  await expect(page).toHaveURL(RETURN_TO);
});

test("パスキーでログインし直すと、新しい session で指定した画面へ戻る", async ({ page }) => {
  reseedFixture("passkey");
  await addVirtualAuthenticator(page);
  await signedIn(page, PASSKEY_EMAIL);
  await page.goto("/account/security");
  await registerPasskeyButton(page).click();
  await expect(passkeyItems(page)).toHaveCount(1);
  const sessionBefore = await sessionIdOf(page);

  await page.goto(reauthenticationUrl());
  await page.getByRole("button", { name: "パスキーでログイン" }).click();

  await expect(page).toHaveURL(RETURN_TO);
  expect(await sessionIdOf(page)).not.toBe(sessionBefore);
});

test("再認証の入口に auth ホストでないプロダクトの host の戻り先を渡すと、不正なリダイレクト URL のエラー画面へ移る", async ({
  page,
}) => {
  await page.goto(reauthenticationUrl("http://app.taimei-code.localhost/"));

  await expect(page).toHaveURL(`${BASE_URL}/auth/error?reason=invalid_redirect_url`);
});
