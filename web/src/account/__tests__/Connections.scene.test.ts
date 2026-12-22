import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { ConnectionsMessage, ConnectionsNoDeps, LoadLinkedAccounts } from "../pages/Connections";

const loadedWith = (result: typeof ConnectionsMessage.Type) =>
  Effect.map(HtmlScene.make(ConnectionsNoDeps, {}), (s) => s.resolve(LoadLinkedAccounts, result));

describe("連携アカウントの画面", () => {
  test("better-auth が失敗を返すと失敗の文言を alert で出し、連携アカウントが無いとは出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(ConnectionsMessage.FailedLoadLinkedAccounts());
        s.expect(HtmlLocator.role("heading", { name: "連携アカウント" }))
          .toExist()
          .expect(HtmlLocator.role("alert"))
          .toHaveText("連携アカウントの取得に失敗しました")
          .expect(Locator.text("連携アカウントはありません。"))
          .toBeAbsent();
      }),
    );
  });

  test("空の一覧なら連携アカウントが無いと出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(
          ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [] }),
        );
        s.expect(Locator.text("連携アカウントはありません。")).toExist();
      }),
    );
  });

  test("一覧の連携先と account id を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(
          ConnectionsMessage.SucceededLoadLinkedAccounts({
            accounts: [{ id: "a1", providerId: "github", accountId: "12345" }],
          }),
        );
        s.expect(Locator.text("GitHub")).toExist().expect(Locator.text("12345")).toExist();
      }),
    );
  });

  test("GitHub 以外の連携先は、icon の代わりに連携先の名前の頭文字を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(
          ConnectionsMessage.SucceededLoadLinkedAccounts({
            accounts: [{ id: "a1", providerId: "google", accountId: "12345" }],
          }),
        );
        s.expect(HtmlLocator.role("listitem")).toHaveText("ggoogle12345");
      }),
    );
  });
});
