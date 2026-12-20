import { expect, test } from "@playwright/test";
import {
  type MainFrameDocumentRequests,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
  watchMainFrameDocumentRequests,
} from "./helpers";
import { declaredFailure, routeEndpoint } from "./contract-mock";

const expectSignInDocumentReturningTo = (documents: MainFrameDocumentRequests, path: string) =>
  expect
    .poll(() =>
      documents
        .urls()
        .some(
          (url) =>
            url.pathname === "/auth/" &&
            new URL(url.searchParams.get("redirect_url") ?? "", url.origin).pathname === path,
        ),
    )
    .toBe(true);

test("画面の途中で SPA の API が Unauthorized を返すと、今の画面を戻り先にして共通ログイン画面へ移る", async ({
  page,
}) => {
  reseedFixture("switch");
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await routeEndpoint(
    page,
    "membership.list",
    (route) => route.fulfill(declaredFailure("membership.list", "Unauthorized")),
    { times: 1 },
  );

  const documents = watchMainFrameDocumentRequests(page);
  await page.goto("/account/members");

  await expectSignInDocumentReturningTo(documents, "/account/members");
  await expect(page).toHaveURL(/\/account\/members/);
});

test("招待の受諾が Unauthorized を受けると、受諾の失敗の文言を出さずに共通ログイン画面へ移る", async ({
  page,
}) => {
  reseedFixture("invitation");
  await signInWithMagicLink(page, "e2e-signin@example.com");
  await routeEndpoint(
    page,
    "invitation.accept",
    (route) => route.fulfill(declaredFailure("invitation.accept", "Unauthorized")),
    { times: 1 },
  );

  const documents = watchMainFrameDocumentRequests(page);
  await page.goto("/auth/signup/accept-invitation?invitation_token=e2e-invitation-token");

  await expectSignInDocumentReturningTo(documents, "/auth/signup/accept-invitation");
  await expect(page.getByText("招待の受諾に失敗しました。")).toHaveCount(0);
});
