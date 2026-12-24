import { expect, test, type Page } from "@playwright/test";
import { SIGN_IN_LANDING_PATH } from "../web/src/shared/landing-paths";
import { declaredFailure, routeEndpoint } from "./contract-mock";
import {
  decodeTotpSecret,
  enableMfaViaApi,
  expectDocumentRequestedFor,
  MFA_EMAIL,
  mfaRow,
  reseedFixture,
  agePastReauthenticationWindow,
  signInAgainReturningToSecurity,
  signInWithMagicLink,
  totpCode,
  watchMainFrameDocumentRequests,
  watchMainFrameNavigations,
  wrongTotpCode,
} from "./helpers";

const challengePending = (page: Page) =>
  routeEndpoint(page, "mfaChallenge.state", (route) => route.fulfill({ json: { pending: true } }));

const enablingDialog = (page: Page) =>
  page.getByRole("dialog", { name: "多要素認証 (MFA) を有効にする" });

const disablingDialog = (page: Page) =>
  page.getByRole("dialog", { name: "多要素認証 (MFA) を無効にする" });

test.describe.configure({ timeout: 90_000 });

test.beforeEach(() => {
  reseedFixture("mfa");
});

const signOutAndReachChallenge = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/auth\//);

  await signInWithMagicLink(page, MFA_EMAIL);
  await expect(page).toHaveURL(/\/auth\/mfa/);
};

const challengeCodeInput = (page: Page) => page.locator("#mfa-challenge-code");

test("セキュリティページの MFA 行は有効化の前後で Badge と残数が変わる", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");

  const row = mfaRow(page);
  await expect(row.getByText("無効", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "有効にする" })).toBeVisible();
  await expect(row.getByText("リカバリーコードの残り")).toHaveCount(0);

  const { recoveryCodes } = await enableMfaViaApi(page);
  await page.reload();

  await expect(row.getByText("有効", { exact: true })).toBeVisible();
  await expect(row.getByText(`リカバリーコードの残り: ${recoveryCodes.length} 個`)).toBeVisible();
  await expect(row.getByRole("button", { name: "無効にする" })).toBeVisible();
});

test("無効化ダイアログは error を表示し、閉じると入力状態を reset する", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  const { secret } = await enableMfaViaApi(page);
  await page.goto("/account/security");

  const row = mfaRow(page);
  await row.getByRole("button", { name: "無効にする" }).click();
  let dialog = disablingDialog(page);
  await dialog.locator("#mfa-disable-code").fill(await wrongTotpCode(secret));
  await dialog.getByRole("button", { name: "無効にする" }).click();
  await expect(dialog.locator("#mfa-disable-code")).toBeFocused();
  await expect(dialog.locator("#mfa-disable-code")).toHaveAccessibleDescription(
    /入力されたコードが正しくありません。/,
  );

  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toHaveCount(0);
  await row.getByRole("button", { name: "無効にする" }).click();
  dialog = disablingDialog(page);
  await expect(dialog.locator("#mfa-disable-code")).toHaveValue("");
  await expect(dialog.getByText("入力されたコードが正しくありません。")).toHaveCount(0);

  await dialog.locator("#mfa-disable-code").fill(await totpCode(secret));
  await dialog.getByRole("button", { name: "無効にする" }).click();
  await expect(page.getByText("多要素認証 (MFA) を無効にしました。")).toBeVisible();
  await expect(row.getByText("無効", { exact: true })).toBeVisible();
  await expect(row.getByRole("heading", { name: "多要素認証 (MFA)", exact: true })).toBeFocused();
});

const enrollUntilRecoveryCodes = async (page: Page) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");
  await expect(mfaRow(page).getByRole("button", { name: "有効にする" })).toBeVisible();
  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();

  const dialog = enablingDialog(page);
  await expect(dialog.getByRole("img", { name: "認証アプリで読み取る QR コード" })).toBeVisible();
  const secret = decodeTotpSecret((await dialog.locator('p[translate="no"]').innerText()).trim());
  await dialog.getByRole("button", { name: "次へ" }).click();
  await dialog.locator("#mfa-enroll-code").fill(await totpCode(secret));
  await dialog.getByRole("button", { name: "有効にする" }).click();
  await expect(dialog.getByText("このダイアログを閉じると再表示できません")).toBeVisible();
  return dialog;
};

test("有効化ダイアログは QR・確認コード・リカバリーコードの 3 ステップを順に見せる", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");
  await expect(mfaRow(page).getByRole("button", { name: "有効にする" })).toBeVisible();
  const navigations = watchMainFrameNavigations(page);
  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();

  const dialog = enablingDialog(page);
  await expect(dialog.getByRole("img", { name: "認証アプリで読み取る QR コード" })).toBeVisible();
  const secret = decodeTotpSecret((await dialog.locator('p[translate="no"]').innerText()).trim());
  await expect(dialog.getByRole("button", { name: "secret をコピー" })).toBeVisible();

  await dialog.getByRole("button", { name: "次へ" }).click();
  await dialog.locator("#mfa-enroll-code").fill(await totpCode(secret));
  await dialog.getByRole("button", { name: "有効にする" }).click();

  await expect(dialog.getByText("このダイアログを閉じると再表示できません")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "リカバリーコードをコピー" })).toBeVisible();
  const shownRecoveryCodes = await dialog.getByRole("listitem").count();
  expect(shownRecoveryCodes).toBeGreaterThan(0);

  await dialog.getByRole("button", { name: "控えたので閉じる" }).click();
  await expect(page.getByText("多要素認証 (MFA) を有効にしました。")).toBeVisible();
  await expect(
    mfaRow(page).getByText(`リカバリーコードの残り: ${shownRecoveryCodes} 個`),
  ).toBeVisible();
  await expect(mfaRow(page).getByText("有効", { exact: true })).toBeVisible();
  await expect(
    mfaRow(page).getByRole("heading", { name: "多要素認証 (MFA)", exact: true }),
  ).toBeFocused();
  expect(navigations.count()).toBe(0);
});

test("リカバリーコードの表示中に Esc で閉じても MFA 行の見出しに focus が移る", async ({
  page,
}) => {
  await enrollUntilRecoveryCodes(page);

  await page.keyboard.press("Escape");

  await expect(enablingDialog(page)).toHaveCount(0);
  await expect(mfaRow(page).getByText("有効", { exact: true })).toBeVisible();
  await expect(
    mfaRow(page).getByRole("heading", { name: "多要素認証 (MFA)", exact: true }),
  ).toBeFocused();
});

test("有効化ダイアログを閉じて開き直しても同じ secret のまま再登録しない", async ({ page }) => {
  let enrollCalls = 0;
  await routeEndpoint(page, "mfa.enroll", async (route) => {
    enrollCalls++;
    await route.continue();
  });

  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");
  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();

  const dialog = enablingDialog(page);
  const firstSecret = (await dialog.locator('p[translate="no"]').innerText()).trim();
  expect(firstSecret.length).toBeGreaterThan(1);
  expect(firstSecret).not.toBe("—");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();
  const secondSecret = (await dialog.locator('p[translate="no"]').innerText()).trim();

  expect(secondSecret).toBe(firstSecret);
  expect(enrollCalls).toBe(1);
});

test("チャレンジ画面のコード入力欄は種別に応じた入力支援属性と aria を持つ", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await enableMfaViaApi(page);
  await signOutAndReachChallenge(page);

  const input = challengeCodeInput(page);
  await expect(input).toHaveAttribute("autocomplete", "one-time-code");
  await expect(input).toHaveAttribute("inputmode", "numeric");
  await expect(input).toHaveAccessibleName("確認コード");
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await expect(input).toHaveAttribute("aria-describedby", "mfa-challenge-code-hint");

  await page.getByRole("button", { name: "リカバリーコードを使う" }).click();
  await expect(input).toHaveAttribute("inputmode", "text");
  await expect(input).toHaveAccessibleName("リカバリーコード");
  await expect(input).toHaveAttribute("autocomplete", "one-time-code");
});

test("cookie 無しで /auth/mfa を直接開くと期限切れ案内だけを出す", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/auth/mfa");

  await expect(page.getByText("セッションの有効期限が切れました")).toBeVisible();
  await expect(page.getByRole("link", { name: "ログイン画面へ" })).toBeVisible();

  await expect(challengeCodeInput(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ログインを続ける" })).toHaveCount(0);
});

test("初期 GET が失敗しても一度の観測で入力を許す", async ({ page }) => {
  let getCalls = 0;
  await routeEndpoint(page, "mfaChallenge.verify", (route) => route.abort());
  await routeEndpoint(page, "mfaChallenge.state", async (route) => {
    getCalls++;
    await route.fulfill({ status: 503, json: {} });
  });

  await page.goto("/auth/mfa");
  await expect(challengeCodeInput(page)).toBeVisible();
  await page.waitForTimeout(200);

  expect(getCalls).toBe(1);
  await expect(page.getByText("セッションの有効期限が切れました")).toHaveCount(0);
});

test("初期観測中は status だけを表示して入力を隠す", async ({ page }) => {
  let releaseObservation: (() => void) | undefined;
  const observationPending = new Promise<void>((resolve) => {
    releaseObservation = resolve;
  });
  await routeEndpoint(page, "mfaChallenge.state", async (route) => {
    await observationPending;
    await route.fulfill({ json: { pending: true } });
  });

  await page.goto("/auth/mfa");
  await expect(page.getByRole("status")).toBeVisible();
  await expect(challengeCodeInput(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ログインを続ける" })).toHaveCount(0);

  releaseObservation?.();
  await expect(challengeCodeInput(page)).toBeVisible();
});

test("Abort 済みの古い GET は新しい画面状態を上書きしない", async ({ page }) => {
  let getCalls = 0;
  let releaseFirst: (() => void) | undefined;
  const firstPending = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  await routeEndpoint(page, "mfaChallenge.state", async (route) => {
    getCalls++;
    if (getCalls === 1) {
      await firstPending;
      await route.fulfill({ json: { pending: false } }).catch(() => undefined);
      return;
    }
    await route.fulfill({ json: { pending: true } });
  });

  await page.goto("/auth/mfa");
  await expect(page.getByRole("status")).toBeVisible();
  await page.evaluate(() => {
    history.pushState({}, "", "/auth/error");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.evaluate(() => {
    history.pushState({}, "", "/auth/mfa");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(challengeCodeInput(page)).toBeVisible();

  releaseFirst?.();
  await page.waitForTimeout(200);
  expect(getCalls).toBe(2);
  await expect(challengeCodeInput(page)).toBeVisible();
  await expect(page.getByText("セッションの有効期限が切れました")).toHaveCount(0);
});

test("verify 中は操作を止め、同期二重 submit でも POST は一回", async ({ page }) => {
  let postCalls = 0;
  let releaseVerify: (() => void) | undefined;
  const verifyPending = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  await challengePending(page);
  await routeEndpoint(page, "mfaChallenge.verify", async (route) => {
    postCalls++;
    await verifyPending;
    await route.fulfill(declaredFailure("mfaChallenge.verify", "InvalidCode"));
  });

  await page.goto("/auth/mfa");
  await challengeCodeInput(page).fill("123456");
  await page.locator("form").evaluate((form) => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  await expect.poll(() => postCalls).toBe(1);
  await expect(challengeCodeInput(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "ログインを続ける" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "リカバリーコードを使う" })).toBeDisabled();
  await expect(page.locator("#mfa-challenge-code-error")).toHaveCount(0);

  releaseVerify?.();
  await expect(page.locator("#mfa-challenge-code-error")).toHaveText(
    "入力されたコードが正しくありません。",
  );
  expect(postCalls).toBe(1);

  await page.getByRole("button", { name: "リカバリーコードを使う" }).click();
  await expect(page.locator("#mfa-challenge-code-error")).toHaveCount(0);
  await expect(challengeCodeInput(page)).toHaveValue("");
  await expect(challengeCodeInput(page)).toHaveAttribute("inputmode", "text");
});

test("unmount 後も送信済み POST は完了し、遅い成功で遷移しない", async ({ page }) => {
  let postStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    postStarted = resolve;
  });
  let releaseVerify: (() => void) | undefined;
  const verifyPending = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  let postCompleted = false;
  await challengePending(page);
  await routeEndpoint(page, "mfaChallenge.verify", async (route) => {
    postStarted?.();
    await verifyPending;
    await route.fulfill({ json: { redirect_url: "/account" } });
    postCompleted = true;
  });

  await page.goto("/auth/mfa");
  await challengeCodeInput(page).fill("123456");
  await page.getByRole("button", { name: "ログインを続ける" }).click();
  await started;
  await page.evaluate(() => {
    history.pushState({}, "", "/auth/error");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page).toHaveURL(/\/auth\/error$/);
  await expect(challengeCodeInput(page)).toHaveCount(0);

  releaseVerify?.();
  await expect.poll(() => postCompleted).toBe(true);
  await expect(page).toHaveURL(/\/auth\/error$/);
  await expect(challengeCodeInput(page)).toHaveCount(0);
});

test("「ログインをやり直す」は末尾スラッシュ無しの共通ログイン画面を指す", async ({ page }) => {
  await challengePending(page);
  await routeEndpoint(page, "mfaChallenge.verify", (route) =>
    route.fulfill(declaredFailure("mfaChallenge.verify", "InvalidCode")),
  );
  await page.goto("/auth/mfa");

  const href = await page.getByRole("link", { name: "ログインをやり直す" }).getAttribute("href");

  expect(href?.startsWith(`${SIGN_IN_LANDING_PATH}&redirect_url=`)).toBe(true);
});

test("空の code は verify を呼ばず、入力欄に誤りを示して focus する", async ({ page }) => {
  let postCalls = 0;
  await challengePending(page);
  await routeEndpoint(page, "mfaChallenge.verify", async (route) => {
    postCalls++;
    await route.abort();
  });

  await page.goto("/auth/mfa");
  await page.getByRole("button", { name: "ログインを続ける" }).click();

  await expect(challengeCodeInput(page)).toBeFocused();
  await expect(page.getByText("確認コードを入力してください。")).toBeVisible();
  expect(postCalls).toBe(0);
});

test("MFA 有効化後のログインはチャレンジ画面を挟み、通過すると履歴を積まずに元の遷移先に着地する", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await expect(page).toHaveURL(/\/account/);
  const { secret } = await enableMfaViaApi(page);

  await signOutAndReachChallenge(page);
  await expect(page.getByText("ログインを完了するには、追加の確認が必要です")).toBeVisible();
  const historyLengthOnChallenge = await page.evaluate(() => history.length);

  await challengeCodeInput(page).fill(await totpCode(secret));
  const documents = watchMainFrameDocumentRequests(page);
  await page.getByRole("button", { name: "ログインを続ける" }).click();

  await expect(page).toHaveURL(/\/account$/);
  await expectDocumentRequestedFor(documents, "/account");
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLengthOnChallenge);
});

test("リカバリーコードでもチャレンジを通過でき、使った 1 本だけ残数が減る", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  const { recoveryCodes } = await enableMfaViaApi(page);

  await signOutAndReachChallenge(page);
  await page.getByRole("button", { name: "リカバリーコードを使う" }).click();
  await challengeCodeInput(page).fill(recoveryCodes[0]);
  await page.getByRole("button", { name: "ログインを続ける" }).click();

  await expect(page).toHaveURL(/\/account$/);

  await page.goto("/account/security");
  await expect(
    mfaRow(page).getByText(`リカバリーコードの残り: ${recoveryCodes.length - 1} 個`),
  ).toBeVisible();
});

test("誤ったコードはチャレンジ画面に留まり、inline エラーを出す", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  const { secret } = await enableMfaViaApi(page);

  await signOutAndReachChallenge(page);
  await challengeCodeInput(page).fill(await wrongTotpCode(secret));
  await page.getByRole("button", { name: "ログインを続ける" }).click();

  const inlineError = page.locator("#mfa-challenge-code-error");
  await expect(inlineError).toHaveText("入力されたコードが正しくありません。");
  await expect(inlineError).toHaveClass(/text-destructive/);
  await expect(challengeCodeInput(page)).toHaveAttribute("aria-invalid", "true");
  await expect(challengeCodeInput(page)).toHaveAttribute(
    "aria-describedby",
    "mfa-challenge-code-hint mfa-challenge-code-error",
  );
  await expect(page).toHaveURL(/\/auth\/mfa/);

  await expect(page.locator("body")).not.toContainText(/invalid[_-]?code|two[_-]?factor/i);
});

test("MFA の状態の取得が失敗すると、取得できなかった旨を出す", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  let failedRequests = 0;
  await routeEndpoint(page, "mfa.status", async (route) => {
    failedRequests++;
    await route.fulfill({ status: 500, body: "" });
  });

  await page.goto("/account/security");

  await expect(page.getByRole("alert")).toHaveText(
    "多要素認証 (MFA) の設定状態を取得できませんでした。",
  );
  expect(failedRequests).toBeGreaterThanOrEqual(1);
});

test("有効化が EnrollmentChanged で失敗した後に開き直すと、登録をやり直す", async ({ page }) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  let enrollRequests = 0;
  await routeEndpoint(page, "mfa.enroll", async (route) => {
    enrollRequests++;
    await route.continue();
  });
  await routeEndpoint(page, "mfa.activate", async (route) => {
    await route.fulfill(declaredFailure("mfa.activate", "EnrollmentChanged"));
  });
  await page.goto("/account/security");

  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();
  const dialog = enablingDialog(page);
  await dialog.getByRole("button", { name: "次へ" }).click();
  await dialog.locator("#mfa-enroll-code").fill("123456");
  await dialog.getByRole("button", { name: "有効にする" }).click();
  await expect(dialog.locator("#mfa-enroll-code")).toHaveAccessibleDescription(
    /登録情報が更新されました。もう一度登録を開始してください。/,
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await mfaRow(page).getByRole("button", { name: "有効にする" }).click();
  await expect(enablingDialog(page).getByRole("button", { name: "次へ" })).toBeVisible();
  expect(enrollRequests).toBe(2);
});

test("有効化で再認証が要ると入口へ移り、ログインし直すとセキュリティの画面へ戻って、同じ secret のまま有効化できる", async ({
  page,
}) => {
  await signInWithMagicLink(page, MFA_EMAIL);
  await page.goto("/account/security");

  const dialog = enablingDialog(page);
  const showSecret = async (): Promise<string> => {
    await mfaRow(page).getByRole("button", { name: "有効にする" }).click();
    const secret = (await dialog.locator('p[translate="no"]').innerText()).trim();
    await dialog.getByRole("button", { name: "次へ" }).click();
    return secret;
  };
  const activateWith = async (secret: string): Promise<void> => {
    await dialog.locator("#mfa-enroll-code").fill(await totpCode(decodeTotpSecret(secret)));
    await dialog.getByRole("button", { name: "有効にする" }).click();
  };

  const firstSecret = await showSecret();
  await agePastReauthenticationWindow(page);
  const documents = watchMainFrameDocumentRequests(page);
  await activateWith(firstSecret);
  await expectDocumentRequestedFor(documents, "/auth/reauthenticate");

  await signInAgainReturningToSecurity(page, MFA_EMAIL);

  expect(await showSecret()).toBe(firstSecret);
  await activateWith(firstSecret);
  await expect(dialog.getByText("このダイアログを閉じると再表示できません")).toBeVisible();
  await dialog.getByRole("button", { name: "控えたので閉じる" }).click();
  await expect(mfaRow(page).getByText("有効", { exact: true })).toBeVisible();
});
