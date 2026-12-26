import { expect, test } from "@playwright/test";
import { routeEndpoint } from "./contract-mock";
import { BASE_URL, signInWithMagicLink } from "./helpers";

test("SPA が読めない形の応答が届くと、値を含めずに要求の path と項目の位置を auth ホストへ 1 回知らせる", async ({
  page,
}) => {
  await signInWithMagicLink(page, "e2e-signin@example.com");
  await expect(page).toHaveURL(`${BASE_URL}/account`);
  await routeEndpoint(page, "mfa.status", (route) =>
    route.fulfill({ json: { enabled: "はい", recovery_codes_remaining: 0 } }),
  );
  const report = page.waitForRequest("**/api/unreadable-responses");

  await page.getByRole("link", { name: "セキュリティ" }).click();

  const sent = await report;
  expect(sent.postDataJSON()).toEqual({
    method: "GET",
    path: "/api/account/mfa",
    positions: ["enabled"],
  });
  expect((await sent.response())?.status()).toBe(200);
  await expect(page.getByText("多要素認証 (MFA) の設定状態を取得できませんでした。")).toBeVisible();
});
