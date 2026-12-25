import { expect, type Page, test } from "@playwright/test";
import { routeEndpoint, routeOutsideContract } from "./contract-mock";
import {
  BASE_URL,
  noticeText,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
  watchMainFrameDocumentRequests,
} from "./helpers";

const PROFILE_URL = `${BASE_URL}/account`;
const PUBLIC_BLOB = "https://e2e.public.blob.vercel-storage.com";
const PHOTO_URL = `${PUBLIC_BLOB}/me.png`;

const photoInput = (page: Page) => page.getByLabel("画像を変更");

const shownPhoto = (page: Page) => page.getByRole("main").getByRole("img");

const openProfile = async (page: Page) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await expect(page).toHaveURL(PROFILE_URL);
  await expect(photoInput(page)).toBeEnabled();
};

const answerBlobUpload = async (page: Page) => {
  const clientToken = `vercel_blob_client_store_${btoa(`signature.${btoa(JSON.stringify({ pathname: "me.png" }))}`)}`;
  await routeEndpoint(page, "account.avatarUploadToken", (route) =>
    route.fulfill({ json: { type: "blob.generate-client-token", clientToken } }),
  );
  await routeOutsideContract(page, /^https:\/\/vercel\.com\/api\/blob/, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        url: PHOTO_URL,
        downloadUrl: PHOTO_URL,
        pathname: "me.png",
        contentType: "image/png",
        contentDisposition: "inline",
        etag: "etag",
      },
    }),
  );
  await routeOutsideContract(page, `${PUBLIC_BLOB}/**`, (route) =>
    route.fulfill({ contentType: "image/png", body: "" }),
  );
};

test.beforeEach(() => reseedFixture("switch"));

test("session が切れた後に名前を保存すると、今の画面を戻り先にして共通ログイン画面へ移る", async ({
  page,
}) => {
  await openProfile(page);
  const documents = watchMainFrameDocumentRequests(page);
  await page.context().clearCookies();

  await page.getByRole("button", { name: "保存" }).click();

  await expect
    .poll(() =>
      documents
        .urls()
        .filter((url) => url.pathname === "/auth/")
        .map((url) => url.searchParams.get("redirect_url")),
    )
    .toContain(PROFILE_URL);
});

test("名前を保存して写真を選ぶと、再読み込みしても新しい名前と写真が出る", async ({ page }) => {
  await openProfile(page);
  await answerBlobUpload(page);
  const name = page.getByLabel("名前");

  await name.fill("E2E Renamed");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(noticeText(page, "保存しました。")).toBeVisible();
  await photoInput(page).setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: Buffer.from("x"),
  });
  await expect(shownPhoto(page)).toHaveAttribute("src", PHOTO_URL);

  await page.reload();
  await expect(name).toHaveValue("E2E Renamed");
  await expect(shownPhoto(page)).toHaveAttribute("src", PHOTO_URL);
});

test("プロフィール写真のファイルの入力欄は keyboard の focus を受ける", async ({ page }) => {
  await openProfile(page);

  await photoInput(page).focus();

  await expect(photoInput(page)).toBeFocused();
});
