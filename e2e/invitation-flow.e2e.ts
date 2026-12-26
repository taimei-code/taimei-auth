import { expect, type Page } from "@playwright/test";
import {
  authEntryUrl,
  BASE_URL,
  discardSession,
  expectDocumentRequestedFor,
  mailedLink,
  newEmail,
  sendMagicLinkFromForm,
  signInNewUser,
  test,
  watchMainFrameDocumentRequests,
} from "./helpers";

const invitationTokenIn = (link: string): string => {
  const callbackURL = new URL(link).searchParams.get("callbackURL") ?? "";
  return new URL(callbackURL).searchParams.get("invitation_token") ?? "";
};

const invitedByNewOwner = async (page: Page, email: string): Promise<string> => {
  const { companyIds } = await signInNewUser(page);
  const response = await page.request.post(`/api/account/companies/${companyIds[0]}/invitations`, {
    headers: { origin: BASE_URL },
    data: { email, role: "MEMBER" },
  });
  expect(response.status()).toBe(200);
  await discardSession(page);
  return invitationTokenIn(await mailedLink(email));
};

test("共通ログイン画面からの magic link でも招待を受諾でき /account に到達する", async ({
  page,
}) => {
  let acceptPosts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/account/accept-invitation")) {
      acceptPosts++;
    }
  });
  const inviteeEmail = newEmail("invitee");
  const invitationToken = await invitedByNewOwner(page, inviteeEmail);
  await page.goto(authEntryUrl({ invitationToken }));

  await expect(page.getByRole("button", { name: "Magic Link を送信" })).toBeVisible();
  await expect(page.getByRole("button", { name: "GitHub でログイン" })).toHaveCount(0);

  const link = await sendMagicLinkFromForm(page, inviteeEmail);
  const documents = watchMainFrameDocumentRequests(page);

  await page.goto(link);

  await expect(page).toHaveURL(/\/account/);
  await expect(page.getByRole("heading", { name: "プロフィール" })).toBeVisible();
  expect(acceptPosts).toBe(1);
  await expectDocumentRequestedFor(documents, "/account");

  await page.goto("/account/members");
  const list = page.getByRole("region", { name: "メンバー一覧" });
  await expect(list.getByText(inviteeEmail).first()).toBeVisible();
});

test("メンバー画面が受けた redirect_url へ、招待された人が受諾後に着地する", async ({
  page,
  browser,
}) => {
  const redirectUrl = `${BASE_URL}/health`;
  const inviteeEmail = newEmail("invitee");
  await signInNewUser(page);
  await page.goto(
    `/account/members?service_name=taimei&redirect_url=${encodeURIComponent(redirectUrl)}`,
  );
  const inviteForm = page.getByRole("region", { name: "メンバーを招待" });
  await inviteForm.getByLabel("メールアドレス").fill(inviteeEmail);
  await inviteForm.getByRole("button", { name: "招待する" }).click();
  const invitationLink = await mailedLink(inviteeEmail);

  const inviteePage = await (await browser.newContext()).newPage();
  await inviteePage.goto(invitationLink);
  await expect(inviteePage).toHaveURL(redirectUrl);
});
