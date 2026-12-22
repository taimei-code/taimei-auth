import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { HtmlHead } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { whileBetterAuthAnswers } from "../../account/__tests__/better-auth-answers";
import { ACCOUNT_PAGES } from "../account/pages";
import { ACCOUNT_ROUTER } from "../account/route";
import { runAccountAppAt } from "./account-app-play";

const MIGRATED_PAGES = [
  {
    name: "セッション",
    path: "/account/sessions",
    answered: [
      {
        id: "s1",
        userAgent: "Firefox on Linux",
        ipAddress: "127.0.0.1",
        expiresAt: "2026-11-09T09:00:00.000Z",
      },
    ],
    shown: "Firefox on Linux",
  },
  {
    name: "連携アカウント",
    path: "/account/connections",
    answered: [{ id: "a1", providerId: "github", accountId: "12345" }],
    shown: "12345",
  },
];

describe("application に組み込んだ page", () => {
  test.each(
    MIGRATED_PAGES,
  )("sidebar で $name へ移ると、見出しと一覧を出し、title が替わり、page は押した link から focus を奪わない", async ({
    name,
    path,
    answered,
    shown,
  }) => {
    const link = HtmlLocator.role("link", { name });
    const moved = await whileBetterAuthAnswers({ status: 200, body: answered }, () =>
      runAccountAppAt(
        "/account/security",
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.focus(link);
            yield* router.navigate(path);
            yield* play.expect(HtmlLocator.role("heading", { name })).toExist();
            yield* play.expect(Locator.text(shown)).toExist();
            yield* play.expect(link).toBeFocused();
            return play.root.head<HtmlHead.HtmlHead>().title;
          }),
        { pages: ACCOUNT_PAGES },
      ),
    );
    expect(moved).toBe(`${name} | taimei-auth`);
  });

  test("router は、移動の後に押した link の focus を document の先頭へ戻さない (Router.memory は focus を動かさないので、上の test では見えない)", () => {
    expect(ACCOUNT_ROUTER.focus).toBe(false);
  });
});
