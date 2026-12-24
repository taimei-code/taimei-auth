import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { HtmlHead } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  BETTER_AUTH_FAILURE,
  SIGNED_IN,
  whileBetterAuthAnswers,
  whileProfileUpdateAnswers,
} from "../../account/__tests__/better-auth-answers";
import { securityApi } from "../../account/__tests__/security-play";
import {
  CANDIDATES_OF_A,
  MATE,
  OWNED_COMPANY,
  MEMBERSHIPS,
  membershipsAnswer,
} from "../../company/__tests__/companies-play";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { membersOnWire } from "../../shared/__tests__/ownership-transfer-screen";
import { ACCOUNT_PAGES } from "../account/pages";
import { ACCOUNT_ROUTER } from "../account/route";
import { issuedTagsOf, runAccountAppAt, untilIssued } from "./account-app-play";

const securityAndCompaniesApi = () => {
  const api = securityApi({ mfa: 7 });
  api.answerWith(MEMBERSHIPS, () => membershipsAnswer(OWNED_COMPANY));
  api.answerWith(CANDIDATES_OF_A, () => Response.json(membersOnWire([MATE.userId, MATE.label])));
  return api;
};

const MIGRATED_PAGES = [
  {
    name: "所属事業所",
    from: "/account/security",
    path: "/account/companies",
    answered: SIGNED_IN.body,
    shown: "オーナー ・ 法人",
  },
  {
    name: "メンバー",
    from: "/account/security",
    path: "/account/members",
    answered: SIGNED_IN.body,
    shown: "user-mate@example.com",
  },
  {
    name: "事業所設定",
    from: "/account/security",
    path: "/account/company-settings",
    answered: SIGNED_IN.body,
    shown: "事業所名と事業形態の編集",
  },
  {
    name: "セキュリティ",
    from: "/account",
    path: "/account/security",
    answered: SIGNED_IN.body,
    shown: "リカバリーコードの残り: 7 個",
  },
  {
    name: "プロフィール",
    from: "/account/security",
    path: "/account",
    answered: SIGNED_IN.body,
    shown: "プロフィール写真",
  },
  {
    name: "セッション",
    from: "/account/security",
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
    from: "/account/security",
    path: "/account/connections",
    answered: [{ id: "a1", providerId: "github", accountId: "12345" }],
    shown: "12345",
  },
];

describe("application に組み込んだ page", () => {
  test.each(
    MIGRATED_PAGES,
  )("sidebar で $name へ移ると、見出しと内容を出し、title が替わり、page は押した link から focus を奪わない", async ({
    name,
    from,
    path,
    answered,
    shown,
  }) => {
    const link = HtmlLocator.role("link", { name });
    const moved = await whileBetterAuthAnswers({ status: 200, body: answered }, () =>
      runAccountAppAt(
        from,
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.focus(link);
            yield* router.navigate(path);
            yield* arrived;
            yield* play.expect(HtmlLocator.role("heading", { name })).toExist();
            yield* play.expect(Locator.text(shown)).toExist();
            yield* play.expect(link).toBeFocused();
            return play.root.head<HtmlHead.HtmlHead>().title;
          }),
        { pages: ACCOUNT_PAGES, spaHttpClient: securityAndCompaniesApi().layer },
      ),
    );
    expect(moved).toBe(`${name} | taimei-auth`);
  });

  test("router は、移動の後に押した link の focus を document の先頭へ戻さない (Router.memory は focus を動かさないので、上の test では見えない)", () => {
    expect(ACCOUNT_ROUTER.focus).toBe(false);
  });

  const saveButton = HtmlLocator.role("button", { name: "保存" });

  test("プロフィールの保存の成功と失敗を、application が通知する", async () => {
    for (const [answer, text] of [
      [SIGNED_IN, "保存しました。"],
      [BETTER_AUTH_FAILURE, "Internal Server Error"],
    ] as const) {
      await whileProfileUpdateAnswers(answer, () =>
        runAccountAppAt(
          "/account",
          ({ play }) =>
            Effect.gen(function* () {
              yield* play.click(saveButton);
              yield* play.expect(Locator.text(text)).toExist();
            }),
          { pages: ACCOUNT_PAGES },
        ),
      );
    }
  });

  test("退会の要求で session が切れていたら、application がログイン画面へ移す", async () => {
    const issued = await whileBetterAuthAnswers(SIGNED_IN, () =>
      runAccountAppAt(
        "/account",
        ({ play, issued }) =>
          Effect.gen(function* () {
            yield* play.click(HtmlLocator.role("button", { name: "退会する" }));
            yield* play.click(HtmlLocator.role("button", { name: "退会を確定する" }));
            yield* untilIssued(issued, "LeaveToSignIn");
            return issuedTagsOf(issued);
          }),
        {
          pages: ACCOUNT_PAGES,
          deleteAccountAnswer: async () => Response.json({ _tag: "Unauthorized" }, { status: 401 }),
        },
      ),
    );
    expect(issued).toEqual(["LoadReleasedFeatures", "LoadCompanyState", "LeaveToSignIn"]);
  });
});
