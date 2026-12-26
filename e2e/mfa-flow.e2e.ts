import { expect, type Page, test } from "@playwright/test";
import { holdRequest } from "./contract-mock";
import {
  agePastReauthenticationWindow,
  decodeTotpSecret,
  enableMfaViaApi,
  expectDocumentRequestedFor,
  MFA_EMAIL,
  mfaRow,
  passMfaChallenge,
  reseedFixture,
  signInAgainReturningToSecurity,
  signInWithMagicLink,
  totpCode,
  watchMainFrameDocumentRequests,
  watchMainFrameNavigations,
} from "./helpers";

test.describe.configure({ timeout: 90_000 });

test.beforeEach(() => reseedFixture("mfa"));

const enablingDialog = (page: Page) =>
  page.getByRole("dialog", { name: "多要素認証 (MFA) を有効にする" });

const shownSecret = async (page: Page): Promise<string> =>
  (await enablingDialog(page).locator('p[translate="no"]').innerText()).trim();

const activateWith = async (page: Page, secret: string): Promise<void> => {
  const dialog = enablingDialog(page);
  await dialog.locator("#mfa-enroll-code").fill(await totpCode(decodeTotpSecret(secret)));
  await dialog.getByRole("button", { name: "有効にする" }).click();
};

test("MFA の有効化は QR・確認コード・リカバリーコードの順に進み、Esc で閉じると再読み込みなしで行が有効と残数になり、focus は MFA の見出しに移る", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");
  const row = mfaRow(page);
  await expect(row.getByText("無効", { exact: true })).toBeVisible();
  const navigations = watchMainFrameNavigations(page);
  await row.getByRole("button", { name: "有効にする" }).click();

  const dialog = enablingDialog(page);
  await expect(dialog.getByRole("img", { name: "認証アプリで読み取る QR コード" })).toBeVisible();
  const secret = await shownSecret(page);
  await dialog.getByRole("button", { name: "次へ" }).click();
  await activateWith(page, secret);
  await expect(dialog.getByText("このダイアログを閉じると再表示できません")).toBeVisible();
  const shownRecoveryCodes = await dialog.getByRole("listitem").count();
  expect(shownRecoveryCodes).toBeGreaterThan(0);

  await page.keyboard.press("Escape");

  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("多要素認証 (MFA) を有効にしました。")).toBeVisible();
  await expect(row.getByText(`リカバリーコードの残り: ${shownRecoveryCodes} 個`)).toBeVisible();
  await expect(row.getByText("有効", { exact: true })).toBeVisible();
  await expect(row.getByRole("heading", { name: "多要素認証 (MFA)", exact: true })).toBeFocused();
  expect(navigations.count()).toBe(0);
});

test("MFA 有効化後のログインはチャレンジ画面を挟み、通過すると履歴を積まずに元の遷移先に着地する", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await expect(page).toHaveURL(/\/account/);
  const { secret } = await enableMfaViaApi(page);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/auth\//);

  await signInWithMagicLink(page, MFA_EMAIL);
  await expect(page.getByText("ログインを完了するには、追加の確認が必要です")).toBeVisible();
  const historyLengthOnChallenge = await page.evaluate(() => history.length);
  const documents = watchMainFrameDocumentRequests(page);
  await passMfaChallenge(page, secret);

  await expect(page).toHaveURL(/\/account$/);
  await expectDocumentRequestedFor(documents, "/account");
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLengthOnChallenge);
});

test("有効化で再認証が要ると入口へ移り、ログインし直すとセキュリティの画面へ戻って、同じ secret のまま有効化できる", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");
  const dialog = enablingDialog(page);
  const showSecret = async (): Promise<string> => {
    await mfaRow(page).getByRole("button", { name: "有効にする" }).click();
    const secret = await shownSecret(page);
    await dialog.getByRole("button", { name: "次へ" }).click();
    return secret;
  };

  const firstSecret = await showSecret();
  await agePastReauthenticationWindow(page);
  const documents = watchMainFrameDocumentRequests(page);
  await activateWith(page, firstSecret);
  await expectDocumentRequestedFor(documents, "/auth/reauthenticate");

  await signInAgainReturningToSecurity(page, MFA_EMAIL);

  expect(await showSecret()).toBe(firstSecret);
  await activateWith(page, firstSecret);
  await expect(dialog.getByText("このダイアログを閉じると再表示できません")).toBeVisible();
  await dialog.getByRole("button", { name: "控えたので閉じる" }).click();
  await expect(mfaRow(page).getByText("有効", { exact: true })).toBeVisible();
});

test("無効化の途中で「戻る」「進む」をしても、作り直したセキュリティの画面は、無効化が済んだ後の状態を出す", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  const { recoveryCodes } = await enableMfaViaApi(page);
  await page.getByRole("link", { name: "セキュリティ" }).click();
  const disabling = await holdRequest(page, "mfa.disable");
  await mfaRow(page).getByRole("button", { name: "無効にする" }).click();
  const dialog = page.getByRole("dialog", { name: "多要素認証 (MFA) を無効にする" });
  await dialog.getByRole("button", { name: "リカバリーコードを使う" }).click();
  await dialog.getByRole("textbox").fill(recoveryCodes[0] ?? "");
  await dialog.getByRole("button", { name: "無効にする" }).click();
  await expect.poll(disabling.sentCount).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/account$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/account\/security$/);
  await expect(page.getByText("読み込み中…")).toBeVisible();
  await expect(mfaRow(page)).toHaveCount(0);
  disabling.release();

  await expect(mfaRow(page).getByText("無効", { exact: true })).toBeVisible();
});
