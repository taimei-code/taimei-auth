import { expect, type Page, test } from "@playwright/test";
import {
  BASE_URL,
  companySwitcher,
  fieldOf,
  noticeText,
  reseedFixture,
  signInWithMagicLink,
  stringFieldOf,
  SWITCH_EMAIL,
} from "./helpers";
import { declaredFailure, holdRequest, routeEndpoint } from "./contract-mock";

test.beforeEach(() => reseedFixture("switch"));

test("役割変更と削除の後、一覧が取り直されて新しい状態を表示する", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  const list = page.getByRole("region", { name: "メンバー一覧" });
  const mateRole = list.getByRole("combobox", { name: "e2e-switch-a-mate@example.com の役割" });
  await expect(mateRole).toHaveValue("MEMBER");

  const listRequests: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && /\/api\/account\/companies\/[^/]+\/members$/.test(r.url())) {
      listRequests.push(r.url());
    }
  });
  await mateRole.selectOption("ADMIN");
  await expect(page.getByText("E2E SwitchAMate の役割を管理者に変更しました。")).toBeVisible();
  await expect(mateRole).toHaveValue("ADMIN");
  expect(listRequests.length).toBeGreaterThanOrEqual(1);

  await list.getByRole("button", { name: "削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByText(/メンバーを削除しました/)).toBeVisible();
  await expect(list.getByText("E2E SwitchAMate")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "メンバー", exact: true })).toBeFocused();
});

test("役割の変更が拒まれると、文言を出し、select は元の役割へ戻る", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  await routeEndpoint(page, "membership.changeRole", async (route) => {
    await route.fulfill(declaredFailure("membership.changeRole", "Forbidden"));
  });
  const mateRole = mateRoleSelect(page);
  await expect(mateRole).toHaveValue("MEMBER");

  await mateRole.selectOption("ADMIN");

  await expect(noticeText(page, "この役割変更を行う権限がありません。")).toBeVisible();
  await expect(mateRole).toHaveValue("MEMBER");
  await expect(mateRole).toBeEnabled();
});

const mateRoleSelect = (page: Page) =>
  page.getByRole("combobox", { name: "e2e-switch-a-mate@example.com の役割" });

const REFUSED_ROLE_CHANGE = declaredFailure("membership.changeRole", "Forbidden");

for (const { outcome, answer, shownAfter } of [
  { outcome: "成功した", answer: undefined, shownAfter: "ADMIN" },
  {
    outcome: "拒まれた",
    answer: (route: Parameters<Parameters<typeof routeEndpoint>[2]>[0]) =>
      route.fulfill(REFUSED_ROLE_CHANGE),
    shownAfter: "MEMBER",
  },
]) {
  test(`focus のある select で役割を変えると、送信中も、${outcome}後も、focus はその select にあり、送信中は別の役割を選べない`, async ({
    page,
  }) => {
    await signInWithMagicLink(page, SWITCH_EMAIL);
    await page.goto("/account/members");
    const role = mateRoleSelect(page);
    await expect(role).toHaveValue("MEMBER");
    const held = await holdRequest(page, "membership.changeRole", answer);

    await role.focus();
    await role.selectOption("ADMIN");
    await expect.poll(held.sentCount).toBe(1);
    await expect(role).toBeDisabled();
    await expect(role).toBeFocused();
    expect(
      await role
        .locator("option:not(:checked)")
        .evaluateAll((options) => options.map((option) => option.matches(":disabled"))),
    ).toEqual([true, true]);

    held.release();
    await expect(role).toBeEnabled();
    await expect(role).toHaveValue(shownAfter);
    await expect(role).toBeFocused();
  });
}

test("キーボードで事業所を切り替えると、切り替え中も、切り替わった後も、focus は切り替えの select にある", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  const switcher = companySwitcher(page);
  await expect(switcher.locator("option:checked")).toHaveText("e2e-co-switch-a");
  const held = await holdRequest(page, "account.switchCompany");

  await switcher.focus();
  await page.keyboard.type("e2e-co-switch-b");
  await expect.poll(held.sentCount).toBe(1);
  await expect(switcher).toBeDisabled();
  await expect(switcher).toBeFocused();

  held.release();
  await expect(switcher.locator("option:checked")).toHaveText("e2e-co-switch-b");
  await expect(switcher).toBeEnabled();
  await expect(switcher).toBeFocused();
});

test("招待を送る間、focus を招待の役割の select へ移していても失わない", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  const role = page.getByRole("combobox", { name: "役割", exact: true });
  const held = await holdRequest(page, "invitation.create");
  await page.getByLabel("メールアドレス").fill("e2e-switch-invitee@example.com");
  await role.focus();
  await page.evaluate(() => document.querySelector("form")?.requestSubmit());

  await expect.poll(held.sentCount).toBe(1);
  await expect(role).toBeDisabled();
  await expect(role).toBeFocused();
  held.release();
  await expect(noticeText(page, "招待を送信しました。")).toBeVisible();
});

test("キーボードだけで削除の確認を開いて Esc で閉じると focus は「削除」へ戻り、拒まれて閉じた後も同じ所にある", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  await routeEndpoint(page, "membership.remove", async (route) => {
    await route.fulfill(declaredFailure("membership.remove", "LastOwner"));
  });
  const remove = page
    .getByRole("region", { name: "メンバー一覧" })
    .getByRole("button", { name: "削除" });
  const confirmation = page.getByRole("dialog", { name: "メンバーの削除" });

  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(remove).toBeFocused();

  await page.keyboard.press("Enter");
  await confirmation.getByRole("button", { name: "削除する" }).focus();
  await page.keyboard.press("Enter");
  await expect(noticeText(page, "最後のオーナーは削除できません。")).toBeVisible();
  await expect(confirmation).toBeHidden();
  await expect(remove).toBeFocused();
});

const jsonOf = async (page: Page, path: string): Promise<unknown> => {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  return response.json();
};

const currentCompanyPath = async (page: Page) =>
  `/api/account/companies/${stringFieldOf(await jsonOf(page, "/api/account/memberships"), "current_company_id")}`;

const idWhere = (rows: unknown, id: string, key: string, value: string): string => {
  const found: unknown = Array.isArray(rows)
    ? rows.find((row) => fieldOf(row, key) === value)
    : undefined;
  return stringFieldOf(found, id);
};

const postBehindThePage = async (page: Page, path: string) =>
  expect((await page.request.post(path, { headers: { origin: BASE_URL } })).status()).toBe(200);

const removeMateBehindThePage = async (page: Page) => {
  const company = await currentCompanyPath(page);
  const members = fieldOf(await jsonOf(page, `${company}/members`), "members");
  const mateId = idWhere(members, "user_id", "user_email", "e2e-switch-a-mate@example.com");
  await postBehindThePage(page, `${company}/members/${mateId}/remove`);
};

const MEMBER_GONE = "このメンバーは既に事業所から外れています。";

test("先に外されたメンバーを削除すると、外れていることを伝えて行を消し、focus を見出しへ移す", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  await expect(mateRoleSelect(page)).toBeVisible();
  await removeMateBehindThePage(page);

  const list = page.getByRole("region", { name: "メンバー一覧" });
  await list.getByRole("button", { name: "削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();

  await expect(noticeText(page, MEMBER_GONE)).toBeVisible();
  await expect(list.getByText("E2E SwitchAMate")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "メンバー", exact: true })).toBeFocused();
});

test("先に外されたメンバーの役割を変えると、外れていることを伝えて行を消し、focus を見出しへ移す", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  await expect(mateRoleSelect(page)).toBeVisible();
  await removeMateBehindThePage(page);

  await mateRoleSelect(page).focus();
  await mateRoleSelect(page).selectOption("ADMIN");

  await expect(noticeText(page, MEMBER_GONE)).toBeVisible();
  await expect(mateRoleSelect(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "メンバー", exact: true })).toBeFocused();
});

test("先に取り消された招待を取り消すと、済んでいることを伝えて行を消す", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  const inviteeEmail = "e2e-switch-invitee@example.com";
  await page.getByLabel("メールアドレス").fill(inviteeEmail);
  await page.getByRole("button", { name: "招待する" }).click();
  const pending = page.getByRole("region", { name: "招待中" });
  await expect(pending.getByText(inviteeEmail)).toBeVisible();
  const company = await currentCompanyPath(page);
  const invitations = fieldOf(await jsonOf(page, `${company}/invitations`), "invitations");
  const invitationId = idWhere(invitations, "id", "email", inviteeEmail);
  await postBehindThePage(page, `${company}/invitations/${invitationId}/revoke`);

  await pending.getByRole("button", { name: "取消" }).click();

  await expect(noticeText(page, "この招待は既に受諾されたか、取り消されています。")).toBeVisible();
  await expect(pending.getByText(inviteeEmail)).toHaveCount(0);
});

test("招待を作ると招待中に出て、取り消すと消える", async ({ page }) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  const inviteeEmail = "e2e-switch-invitee@example.com";

  await page.getByLabel("メールアドレス").fill(inviteeEmail);
  await page.getByRole("button", { name: "招待する" }).click();
  await expect(page.getByText("招待を送信しました。")).toBeVisible();
  const pending = page.getByRole("region", { name: "招待中" });
  await expect(pending.getByText(inviteeEmail)).toBeVisible();

  await pending.getByRole("button", { name: "取消" }).click();
  await expect(page.getByText("招待を取り消しました。")).toBeVisible();
  await expect(pending.getByText(inviteeEmail)).toHaveCount(0);
});

test("招待の送信が試行枠の 429 (RateLimited) を受けると、回数の上限の文言を出す", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
  await routeEndpoint(page, "invitation.create", async (route) => {
    await route.fulfill(declaredFailure("invitation.create", "RateLimited"));
  });

  await page.getByLabel("メールアドレス").fill("e2e-switch-invitee@example.com");
  await page.getByRole("button", { name: "招待する" }).click();

  await expect(
    noticeText(page, "招待の送信回数が上限に達しました。時間をおいて再試行してください。"),
  ).toBeVisible();
  await expect(page.getByText("招待を送信しました。")).toHaveCount(0);
});

test("メンバー一覧と招待中の一覧の取得が失敗すると、見出しを残して取得できなかった旨を出す", async ({
  page,
}) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  let failedRequests = 0;
  for (const endpoint of ["membership.list", "invitation.pending"]) {
    await routeEndpoint(page, endpoint, async (route) => {
      failedRequests++;
      await route.fulfill({ status: 500, body: "" });
    });
  }

  await page.goto("/account/members");

  await expect(page.getByRole("heading", { name: "メンバー", exact: true })).toBeVisible();
  const list = page.getByRole("region", { name: "メンバー一覧" });
  await expect(list.getByRole("alert")).toHaveText("メンバーの一覧を取得できませんでした。");
  await expect(list.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByText("招待中の一覧を取得できませんでした。")).toBeVisible();
  expect(failedRequests).toBeGreaterThanOrEqual(2);
});
