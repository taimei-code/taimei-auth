import { expect, type Page, test } from "@playwright/test";
import {
  companySwitcher,
  noticeText,
  reseedFixture,
  signInWithMagicLink,
  SWITCH_EMAIL,
} from "./helpers";
import { declaredFailure, holdRequest, routeEndpoint } from "./contract-mock";

test.beforeEach(() => reseedFixture("switch"));

const mateRoleSelect = (page: Page) =>
  page.getByRole("combobox", { name: "e2e-switch-a-mate@example.com の役割" });

const memberList = (page: Page) => page.getByRole("region", { name: "メンバー一覧" });

const openMembers = async (page: Page) => {
  await signInWithMagicLink(page, SWITCH_EMAIL);
  await page.goto("/account/members");
};

test("役割変更と削除の後、一覧が取り直されて新しい状態を表示する", async ({ page }) => {
  await openMembers(page);
  const list = memberList(page);
  const mateRole = mateRoleSelect(page);
  await expect(mateRole).toHaveValue("MEMBER");

  await mateRole.selectOption("ADMIN");
  await expect(page.getByText("E2E SwitchAMate の役割を管理者に変更しました。")).toBeVisible();
  await expect(mateRole).toHaveValue("ADMIN");

  await list.getByRole("button", { name: "削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByText(/メンバーを削除しました/)).toBeVisible();
  await expect(list.getByText("E2E SwitchAMate")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "メンバー", exact: true })).toBeFocused();
});

for (const { outcome, answer, shownAfter } of [
  { outcome: "成功した", answer: undefined, shownAfter: "ADMIN" },
  {
    outcome: "拒まれた",
    answer: (route: Parameters<Parameters<typeof routeEndpoint>[2]>[0]) =>
      route.fulfill(declaredFailure("membership.changeRole", "Forbidden")),
    shownAfter: "MEMBER",
  },
]) {
  test(`focus のある select で役割を変えると、送信中も、${outcome}後も、focus はその select にあり、送信中は別の役割を選べない`, async ({
    page,
  }) => {
    await openMembers(page);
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
  await openMembers(page);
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
  await openMembers(page);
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
  await openMembers(page);
  await routeEndpoint(page, "membership.remove", (route) =>
    route.fulfill(declaredFailure("membership.remove", "LastOwner")),
  );
  const remove = memberList(page).getByRole("button", { name: "削除" });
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
