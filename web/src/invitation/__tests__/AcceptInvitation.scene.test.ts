import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  AcceptInvitation,
  AcceptInvitationPageEvents,
  AcceptInvitationPageMessage,
  AcceptInvitationPageNoDeps,
} from "../pages/AcceptInvitation";

const HEADING = "招待を受諾できませんでした";

const opened = () =>
  HtmlScene.make(AcceptInvitationPageNoDeps, {
    invitationToken: "token",
    redirectUrl: "/account",
  });

describe("招待の受諾の画面", () => {
  test("確かめと受諾の間は status だけを出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.expect(HtmlLocator.role("status"))
          .toExist()
          .expect(Locator.text(HEADING))
          .toBeAbsent()
          .resolve(AcceptInvitation, AcceptInvitationPageMessage.SucceededAcceptInvitation())
          .emitted(AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: "/account" }));
      }),
    );
  });

  test("受諾できなかった時は、文言と /account へ戻る link を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          AcceptInvitation,
          AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "ExpiredOrUsed" }),
        )
          .expect(Locator.text(HEADING))
          .toExist()
          .expect(Locator.text("この招待は期限切れか、既に使用されています。"))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "アカウントに戻る" }))
          .toHaveAttributes({ href: "/account" })
          .expect(HtmlLocator.role("status"))
          .toBeAbsent();
      }),
    );
  });
});
