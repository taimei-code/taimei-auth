import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { COMPANY_A, COMPANY_B } from "../../account/__tests__/company-memberships";
import { wireMembershipOf } from "../../shared/__tests__/company-memberships-answer";
import {
  answeringSpaHttpClient,
  replyingSpaHttpClient,
} from "../../shared/__tests__/replying-spa-http-client";
import { issuedTagsOf, runAccountAppAt } from "./account-app-play";
import { STAND_IN_PAGE_LABELS } from "./account-stand-in-pages";

const UNAVAILABLE_TEXT = "事業所の情報を取得できませんでした。";

const WIRE_COMPANY_A = wireMembershipOf(COMPANY_A);
const WIRE_COMPANY_B = wireMembershipOf(COMPANY_B);

const MEMBERSHIPS_PATH = "/api/account/memberships";

const wireAnswering = (memberships: () => Response) =>
  answeringSpaHttpClient((url) =>
    url.pathname === MEMBERSHIPS_PATH ? memberships() : new Response(null, { status: 500 }),
  );

const answeredWith = (body: unknown) => wireAnswering(() => Response.json(body));

const disconnected = replyingSpaHttpClient();
disconnected.failToConnect();
const failingToConnect = disconnected.layer;

const COMPANY_PAGES = [
  ["/account/companies", STAND_IN_PAGE_LABELS.Companies],
  ["/account/members", STAND_IN_PAGE_LABELS.Members],
  ["/account/company-settings", STAND_IN_PAGE_LABELS.CompanySettings],
] as const;

const expectPageGiven = (
  path: string,
  label: string,
  wire: ReturnType<typeof answeredWith>,
  given: RegExp,
) =>
  runAccountAppAt(
    path,
    ({ play }) =>
      Effect.gen(function* () {
        const page = HtmlLocator.role("region", { name: label });
        yield* play.expect(page).toHaveText(given);
        yield* play.expect(Locator.text(UNAVAILABLE_TEXT)).toBeAbsent();
      }),
    { spaHttpClient: wire },
  );

describe("現在の事業所が決まっていない所属の画面", () => {
  test("現在の事業所の id が所属の一覧に無い応答では、所属事業所の画面は一覧と切替を出し、メンバーと事業所設定の画面は事業所の選択を求める", async () => {
    const wire = answeredWith({
      current_company_id: "company-x",
      memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
    });
    for (const [path, label] of COMPANY_PAGES) {
      await expectPageGiven(
        path,
        label,
        wire,
        /^未選択 \/ 一覧 事業所A・事業所B(?: \/ 戻り先 無し)?下書きを書く/,
      );
    }
  });

  test("所属の一覧が空でないのに現在の事業所が null の応答では、所属事業所の画面は一覧と切替を出し、メンバーと事業所設定の画面は事業所の選択を求める", async () => {
    const wire = answeredWith({
      current_company_id: null,
      memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
    });
    for (const [path, label] of COMPANY_PAGES) {
      await expectPageGiven(
        path,
        label,
        wire,
        /^未選択 \/ 一覧 事業所A・事業所B(?: \/ 戻り先 無し)?下書きを書く/,
      );
    }
  });

  test("現在の事業所が決まっていない所属では、枠の欄の select から事業所を選べる", async () => {
    await runAccountAppAt(
      "/account/members",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.label("事業所を切り替え")).toHaveValue("");
          yield* play.expect(HtmlLocator.label("事業所を切り替え")).toHaveAttributes(ENABLED);
        }),
      {
        spaHttpClient: answeredWith({
          current_company_id: null,
          memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
        }),
      },
    );
  });
});

describe("現在の事業所の読み込みが失敗した時の事業所の画面", () => {
  test("通信が失敗すると、所属事業所・メンバー・事業所設定の画面は、読み込めなかったことを出し、「事業所が見つかりません。」も空の一覧も出さない", async () => {
    for (const [path, label] of COMPANY_PAGES) {
      await expectPageGiven(
        path,
        label,
        failingToConnect,
        /^取得できなかった Unexpected(?: \/ 戻り先 無し)?下書きを書く/,
      );
    }
  });

  test("通信が失敗しても、プロフィールとセッションの画面は開き、読み込めなかった旨を出さない", async () => {
    await expectPageGiven(
      "/account",
      STAND_IN_PAGE_LABELS.Profile,
      failingToConnect,
      /^取得できなかった Unexpected(?: \/ 戻り先 無し)?下書きを書く/,
    );
    await expectPageGiven(
      "/account/sessions",
      STAND_IN_PAGE_LABELS.Sessions,
      failingToConnect,
      /^事業所に依らない下書きを書く/,
    );
  });
});

describe("現在の事業所の読み込みが成功した時の画面", () => {
  test("現在の事業所が所属の一覧にある応答では、所属事業所・メンバー・事業所設定の画面は、読み込めなかった旨も「事業所が見つかりません。」も出さない", async () => {
    const wire = answeredWith({
      current_company_id: COMPANY_B.companyId,
      memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
    });
    for (const [path, label] of COMPANY_PAGES) {
      await expectPageGiven(
        path,
        label,
        wire,
        /^現在 事業所B・OWNER \/ 一覧 事業所A・事業所B(?: \/ 戻り先 無し)?下書きを書く/,
      );
    }
  });

  test("所属が 0 件で現在の事業所が null の応答は、事業所の登録へ移す", async () => {
    const issued = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("status")).toExist();
          return issuedTagsOf(issued);
        }),
      { spaHttpClient: answeredWith({ current_company_id: null, memberships: [] }) },
    );
    expect(issued).toContain("LeaveToCompanySignup");
  });
});
