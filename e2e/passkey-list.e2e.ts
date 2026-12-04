import { expect, type Page, test } from "@playwright/test";
import { endpointPattern, routeEndpoint } from "./contract-mock";
import {
  type ListedPasskey,
  LONG_ENOUGH_FOR_ANY_LIMIT,
  mfaRow,
  openSecurityListing,
  PASSKEY_EMAIL,
  passkeyItems,
  passkeyRow,
  signInWithMagicLink,
  TIMED_OUT,
} from "./helpers";

const LIST_UNAVAILABLE = "パスキーの一覧を取得できませんでした。";

const listedPasskey: ListedPasskey = {
  id: "passkey-listed",
  created_at: "2026-03-04T03:00:00.000Z",
  last_used_at: null,
  provider_name: null,
};

test.use({ timezoneId: "Asia/Tokyo", locale: "ja-JP" });

const openSecurityWithUnreadable = async (page: Page, passkeys: ReadonlyArray<unknown>) => {
  await routeEndpoint(page, "passkey.list", (route) => route.fulfill({ json: { passkeys } }));
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  await page.goto("/account/security");
};

test("一覧の応答が提供元の名前を持つパスキーは、その項目に提供元の名前が出る", async ({ page }) => {
  await openSecurityListing(page, [
    { ...listedPasskey, provider_name: "Google パスワードマネージャー" },
  ]);

  await expect(passkeyItems(page)).toContainText("Google パスワードマネージャー");
});

test("一覧の応答が提供元の名前を持たないパスキーは、その項目に「パスキー」と出て、画像を出さない", async ({
  page,
}) => {
  await openSecurityListing(page, [listedPasskey]);

  await expect(passkeyItems(page).getByText("パスキー", { exact: true })).toBeVisible();
  expect(await passkeyItems(page).locator("img, svg, picture").count()).toBe(0);
});

test("一覧の応答の登録日時が日時として読めない時、パスキーの行は一覧を取得できなかったと出し、MFA の行も描く", async ({
  page,
}) => {
  await openSecurityWithUnreadable(page, [{ ...listedPasskey, created_at: "not a date" }]);

  await expect(passkeyRow(page).getByText(LIST_UNAVAILABLE)).toBeVisible();
  await expect(mfaRow(page)).toBeVisible();
});

test("一覧の応答の最後に使った日時が日時として読めない時、パスキーの行は一覧を取得できなかったと出し、MFA の行も描く", async ({
  page,
}) => {
  await openSecurityWithUnreadable(page, [{ ...listedPasskey, last_used_at: "not a date" }]);

  await expect(passkeyRow(page).getByText(LIST_UNAVAILABLE)).toBeVisible();
  await expect(mfaRow(page)).toBeVisible();
});

test("日付の境を跨ぐ日時の応答では、browser の時間帯の日付で登録日と最後に使った日が出る", async ({
  page,
}) => {
  await openSecurityListing(page, [
    {
      ...listedPasskey,
      created_at: "2026-03-04T20:00:00.000Z",
      last_used_at: "2026-07-08T20:00:00.000Z",
    },
  ]);

  await expect(passkeyItems(page)).toContainText("登録日 2026/03/05");
  await expect(passkeyItems(page)).toContainText("最後に使った日 2026/07/09");
});

test("一覧の要求に応答が返らないまま時間が過ぎると、読み込み中を消し、一覧を取得できなかったことと時間切れを出す", async ({
  page,
}) => {
  await page.clock.install();
  await routeEndpoint(page, "passkey.list", () => new Promise<void>(() => {}));
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  const requested = page.waitForRequest(endpointPattern("passkey.list"));
  const mfaStatusAnswered = page.waitForResponse(endpointPattern("mfa.status"));
  await page.goto("/account/security");
  await requested;
  await (await mfaStatusAnswered).finished();

  await page.clock.fastForward(LONG_ENOUGH_FOR_ANY_LIMIT);

  await expect(passkeyRow(page).getByText(LIST_UNAVAILABLE)).toBeVisible();
  await expect(passkeyRow(page)).toContainText(TIMED_OUT);
  expect(await page.getByRole("main").getByText("読み込み中").count()).toBe(0);
});

test("一覧の応答が少し遅れて返った時は、一覧が出て、時間切れを出さない", async ({ page }) => {
  await page.clock.install();
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await routeEndpoint(page, "passkey.list", async (route) => {
    await released;
    await route.fulfill({ json: { passkeys: [listedPasskey] } });
  });
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  const requested = page.waitForRequest(endpointPattern("passkey.list"));
  await page.goto("/account/security");
  await requested;

  await page.clock.fastForward("00:01");
  release();

  await expect(passkeyItems(page)).toHaveCount(1);
  expect(await page.getByRole("main").getByText(TIMED_OUT).count()).toBe(0);
});

test("一覧の要求が失敗の応答で終わった時は、一覧を取得できなかったことを出し、時間切れを出さない", async ({
  page,
}) => {
  await routeEndpoint(page, "passkey.list", (route) => route.fulfill({ status: 500, body: "" }));
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  await page.goto("/account/security");

  await expect(passkeyRow(page).getByText(LIST_UNAVAILABLE)).toBeVisible();
  expect(await page.getByRole("main").getByText(TIMED_OUT).count()).toBe(0);
});
