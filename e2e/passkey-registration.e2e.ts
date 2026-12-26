import { expect, type Page, test } from "@playwright/test";
import { routeEndpoint } from "./contract-mock";
import {
  addVirtualAuthenticator,
  agePastReauthenticationWindow,
  enableMfaViaApi,
  openSecurity,
  PASSKEY_EMAIL,
  passkeyItems,
  passkeyRow,
  passMfaChallenge,
  registerPasskeyButton,
  reseedFixture,
  signInAgainFromReauthentication,
  signInWithMagicLink,
} from "./helpers";

const RETRY_PROMPT = /もう一度|やり直/;
const BROWSER_CEREMONY_TIMEOUT_MS = 2_000;

test.beforeEach(() => reseedFixture("passkey"));

const shortenBrowserCeremony = (page: Page) =>
  routeEndpoint(page, "passkey.registrationOptions", async (route) => {
    const response = await route.fetch();
    const options: unknown = await response.json();
    if (typeof options !== "object" || options === null) {
      throw new Error("passkey.registrationOptions の応答が object でない");
    }
    await route.fulfill({
      response,
      json: { ...options, timeout: BROWSER_CEREMONY_TIMEOUT_MS },
    });
  });

test("生体か PIN の確認ありの仮想の authenticator で登録すると、一覧に未使用のパスキーが 1 行増える", async ({
  page,
}) => {
  await addVirtualAuthenticator(page);
  await openSecurity(page);
  await expect(passkeyRow(page)).toContainText("登録したパスキーはありません");

  await registerPasskeyButton(page).click();

  await expect(passkeyItems(page)).toHaveCount(1);
  await expect(passkeyRow(page)).toContainText("未使用");
  await expect(page.getByText("パスキーを登録しました。")).toBeVisible();
});

test("確認を拒んで取り消すと、一覧は変わらず、誤りも出ず、続けて登録できる", async ({ page }) => {
  const authenticator = await addVirtualAuthenticator(page, { userVerified: false });
  await openSecurity(page);

  const options = page.waitForResponse("**/api/account/passkeys/registration-options");
  await registerPasskeyButton(page).click();
  await options;
  await expect(registerPasskeyButton(page)).toBeEnabled();
  expect(await page.getByRole("alert").count()).toBe(0);
  expect(await passkeyItems(page).count()).toBe(0);

  await authenticator.verifyUser();
  await registerPasskeyButton(page).click();
  await expect(passkeyItems(page)).toHaveCount(1);
});

const breakAttestation = (page: Page, storedAtArrival: () => Promise<number>) => {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  routeEndpoint(page, "passkey.register", async (route) => {
    resolve(await storedAtArrival());
    const sent = route.request().postData() ?? "";
    await route.continue({
      postData: sent.replace(/"attestationObject":"[^"]*"/, '"attestationObject":"AAAA"'),
    });
  }).catch(reject);
  return promise;
};

test("登録の検証で拒まれたパスキーは、authenticator からも消える", async ({ page }) => {
  const authenticator = await addVirtualAuthenticator(page);
  await openSecurity(page);
  const storedBeforeRefusal = breakAttestation(page, authenticator.storedCount);

  await registerPasskeyButton(page).click();

  expect(await storedBeforeRefusal).toBe(1);
  await expect(page.getByText(RETRY_PROMPT).first()).toBeVisible();
  await expect.poll(authenticator.storedCount).toBe(0);
  expect(await passkeyItems(page).count()).toBe(0);
});

test("browser の作成が options の示す時間を過ぎて失敗すると、やり直しを促す文言が出る", async ({
  page,
}) => {
  await addVirtualAuthenticator(page, { presence: false });
  await shortenBrowserCeremony(page);
  await openSecurity(page);

  await registerPasskeyButton(page).click();

  await expect(page.getByText(RETRY_PROMPT).first()).toBeVisible();
});

test("MFA が有効な user は、古い session で「登録する」を押すとログインし直しへ送られ、Magic Link と MFA チャレンジを通った後は確認コード無しでパスキーを登録できる", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await addVirtualAuthenticator(page);
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  const { secret } = await enableMfaViaApi(page);
  await page.goto("/account/security");
  await agePastReauthenticationWindow(page);

  await registerPasskeyButton(page).click();
  await signInAgainFromReauthentication(page, PASSKEY_EMAIL);
  await passMfaChallenge(page, secret);
  await expect(page).toHaveURL(/\/account\/security$/);
  await registerPasskeyButton(page).click();

  await expect(passkeyItems(page)).toHaveCount(1);
});
