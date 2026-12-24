import { expect, type Page, test } from "@playwright/test";
import { holdRequest, routeEndpoint, routeOutsideContract } from "./contract-mock";
import {
  BASE_URL,
  expectDocumentRequestedFor,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
  watchMainFrameDocumentRequests,
} from "./helpers";

const PROFILE_URL = `${BASE_URL}/account`;
const PUBLIC_BLOB = "https://e2e.public.blob.vercel-storage.com";

const uploadTokenFor = (pathname: string) => ({
  json: {
    type: "blob.generate-client-token",
    clientToken: `vercel_blob_client_store_${btoa(`signature.${btoa(JSON.stringify({ pathname }))}`)}`,
  },
});

const photo = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from("x") });

const photoInput = (page: Page) => page.getByLabel("画像を変更");

const shownPhoto = (page: Page) => page.getByRole("main").getByRole("img");

const openProfile = async (page: Page) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await expect(page).toHaveURL(PROFILE_URL);
  await expect(photoInput(page)).toBeEnabled();
};

const loseSession = (page: Page) => page.context().clearCookies();

const answerBlobServer = async (page: Page) => {
  await routeOutsideContract(page, /^https:\/\/vercel\.com\/api\/blob/, async (route) => {
    const pathname = new URL(route.request().url()).searchParams.get("pathname") ?? "";
    const url = `${PUBLIC_BLOB}/${pathname}`;
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        url,
        downloadUrl: url,
        pathname,
        contentType: "image/png",
        contentDisposition: "inline",
        etag: "etag",
      },
    });
  });
  await routeOutsideContract(page, `${PUBLIC_BLOB}/**`, (route) =>
    route.fulfill({ contentType: "image/png", body: "" }),
  );
};

test.beforeEach(() => reseedFixture("switch"));

test("session が切れた後に名前を保存すると、文言を出さずに共通ログイン画面へ移る", async ({
  page,
}) => {
  await openProfile(page);
  const documents = watchMainFrameDocumentRequests(page);
  await loseSession(page);

  await page.getByRole("button", { name: "保存" }).click();

  await expectDocumentRequestedFor(documents, "/auth/");
});

test("session が切れた後に写真を選ぶと、文言を出さずに共通ログイン画面へ移る", async ({ page }) => {
  await openProfile(page);
  const documents = watchMainFrameDocumentRequests(page);
  await loseSession(page);

  await photoInput(page).setInputFiles(photo("me.png"));

  await expectDocumentRequestedFor(documents, "/auth/");
});

test("写真の token の取得か送信に失敗すると、日本語の文言を出す", async ({ page }) => {
  await openProfile(page);
  await routeEndpoint(page, "account.avatarUploadToken", (route) =>
    route.fulfill({ status: 500, body: "" }),
  );
  await photoInput(page).setInputFiles(photo("me.png"));
  await expect(page.getByRole("alert")).toHaveText("アップロードに失敗しました");

  await routeEndpoint(page, "account.avatarUploadToken", (route) =>
    route.fulfill(uploadTokenFor("me.png")),
  );
  await routeOutsideContract(page, /^https:\/\/vercel\.com\/api\/blob/, (route) =>
    route.fulfill({
      status: 403,
      headers: { "access-control-allow-origin": "*" },
      json: { error: { code: "forbidden", message: "Access denied" } },
    }),
  );
  await photoInput(page).setInputFiles(photo("me.png"));
  await expect(photoInput(page)).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveText("アップロードに失敗しました");
});

test("写真の送信中に別の page へ移って戻ると、まだ送信中と出て 2 枚目を選べず、済むとその写真が出て保存されている", async ({
  page,
}) => {
  await openProfile(page);
  await answerBlobServer(page);
  const held = await holdRequest(page, "account.avatarUploadToken", (route) =>
    route.fulfill(uploadTokenFor("old.png")),
  );

  await photoInput(page).setInputFiles(photo("old.png"));
  const sending = page.getByLabel("アップロード中…");
  await expect(sending).toBeDisabled();
  await page.getByRole("link", { name: "セッション" }).click();
  await expect(page.getByRole("heading", { name: "セッション", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "プロフィール" }).click();
  await expect(page.getByRole("heading", { name: "プロフィール", exact: true })).toBeVisible();
  await expect(sending).toBeDisabled();

  held.release();
  await expect(photoInput(page)).toBeEnabled();
  await expect(shownPhoto(page)).toHaveAttribute("src", `${PUBLIC_BLOB}/old.png`);
  await page.reload();
  await expect(shownPhoto(page)).toHaveAttribute("src", `${PUBLIC_BLOB}/old.png`);
});
