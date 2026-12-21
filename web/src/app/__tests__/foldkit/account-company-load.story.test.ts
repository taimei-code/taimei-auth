import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import {
  expect as expectScene,
  given as givenScene,
  label,
  role,
  scene,
  text,
} from "foldkit/scene";
import { fromString } from "foldkit/url";

import {
  init,
  LeaveToCompanySignup,
  LoadCompanyState,
  update,
  view,
} from "../../account/foldkit/main";
import { maybePageOf } from "./account-page";
import { replyingSpaHttpClient } from "../../../shared/__tests__/replying-spa-http-client";

const ORIGIN = "https://auth.taimei-code.com";

const UNAVAILABLE_TEXT = "事業所の情報を取得できませんでした。";
const UNSELECTED_TEXT = "事業所を選択してください";
const NO_COMPANY_TEXT = "事業所が見つかりません。";
const NOT_OWNER_TEXT = "事業所設定の編集はオーナーのみ可能です。";

const COMPANY_PATHS = [
  ["所属事業所", "/account/companies"],
  ["メンバー", "/account/members"],
  ["事業所設定", "/account/company-settings"],
] as const;

const ACCOUNT_PATHS = [
  ["プロフィール", "/account", "Profile"],
  ["セッション", "/account/sessions", "Sessions"],
] as const;

const wire = replyingSpaHttpClient();

const urlOf = (href: string) =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const WIRE_COMPANY_A = {
  id: "membership-a",
  company_id: "company-a",
  company_name: "事業所A",
  company_org_code: "CORPORATE",
  role: "OWNER",
  joined_at: "2026-01-01T00:00:00.000Z",
};

const WIRE_COMPANY_B = {
  ...WIRE_COMPANY_A,
  id: "membership-b",
  company_id: "company-b",
  company_name: "事業所B",
};

const loadMessage = () =>
  Effect.runPromise(LoadCompanyState().effect.pipe(Effect.provide(wire.layer)));

const openedAfterLoading = async (path: string) => {
  const message = await loadMessage();
  return update(init(urlOf(`${ORIGIN}${path}`)).model, message);
};

const answeredWith = (body: unknown) => wire.answerWith(200, body);

const expectCompanyScreensToReportUnavailable = async () => {
  for (const [, path] of COMPANY_PATHS) {
    const { model } = await openedAfterLoading(path);

    scene(
      { update, view },
      givenScene(model),
      expectScene(text(UNAVAILABLE_TEXT)).toExist(),
      expectScene(text(NO_COMPANY_TEXT)).toBeAbsent(),
      expectScene(text(NOT_OWNER_TEXT)).toBeAbsent(),
      expectScene(text(WIRE_COMPANY_A.company_name)).toBeAbsent(),
    );
  }
};

const SWITCH_LABEL = "切替";

const expectOnlyCompaniesScreenToListMemberships = async () => {
  const { model: companiesModel } = await openedAfterLoading("/account/companies");
  scene(
    { update, view },
    givenScene(companiesModel),
    expectScene(text(WIRE_COMPANY_A.company_name)).toExist(),
    expectScene(text(WIRE_COMPANY_B.company_name)).toExist(),
    expectScene(role("button", { name: SWITCH_LABEL })).toExist(),
    expectScene(text("選択中")).toBeAbsent(),
    expectScene(text(UNAVAILABLE_TEXT)).toBeAbsent(),
    expectScene(text(NO_COMPANY_TEXT)).toBeAbsent(),
  );
  for (const path of ["/account/members", "/account/company-settings"]) {
    const { model } = await openedAfterLoading(path);
    scene(
      { update, view },
      givenScene(model),
      expectScene(text(UNSELECTED_TEXT)).toExist(),
      expectScene(text(UNAVAILABLE_TEXT)).toBeAbsent(),
      expectScene(text(NO_COMPANY_TEXT)).toBeAbsent(),
      expectScene(text(NOT_OWNER_TEXT)).toBeAbsent(),
    );
  }
};

describe("現在の事業所が決まっていない所属の画面", () => {
  test("現在の事業所の id が所属の一覧に無い応答では、所属事業所の画面は一覧と切替を出し、メンバーと事業所設定の画面は事業所の選択を求める", async () => {
    answeredWith({
      current_company_id: "company-x",
      memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
    });

    await expectOnlyCompaniesScreenToListMemberships();
  });

  test("所属の一覧が空でないのに現在の事業所が null の応答では、所属事業所の画面は一覧と切替を出し、メンバーと事業所設定の画面は事業所の選択を求める", async () => {
    answeredWith({ current_company_id: null, memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B] });

    await expectOnlyCompaniesScreenToListMemberships();
  });

  test("現在の事業所が決まっていない所属では、枠の欄の select から事業所を選べる", async () => {
    answeredWith({ current_company_id: null, memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B] });

    const { model } = await openedAfterLoading("/account/members");

    scene(
      { update, view },
      givenScene(model),
      expectScene(label("事業所を切り替え")).toHaveValue(""),
    );
  });
});

describe("現在の事業所の読み込みが失敗した時の事業所の画面", () => {
  test("通信が失敗すると、所属事業所・メンバー・事業所設定の画面は、読み込めなかったことを出し、「事業所が見つかりません。」も空の一覧も出さない", async () => {
    wire.failToConnect();

    await expectCompanyScreensToReportUnavailable();
  });

  test("通信が失敗しても、プロフィールとセッションの画面は開き、読み込めなかった旨を出さない", async () => {
    wire.failToConnect();

    for (const [, path, pageTag] of ACCOUNT_PATHS) {
      const { model } = await openedAfterLoading(path);

      expect(Option.map(maybePageOf(model), (page) => page._tag)).toEqual(Option.some(pageTag));
      scene({ update, view }, givenScene(model), expectScene(text(UNAVAILABLE_TEXT)).toBeAbsent());
    }
  });
});

describe("現在の事業所の読み込みが成功した時の画面", () => {
  test("現在の事業所が所属の一覧にある応答では、所属事業所・メンバー・事業所設定の画面は、読み込めなかった旨も「事業所が見つかりません。」も出さない", async () => {
    answeredWith({
      current_company_id: WIRE_COMPANY_B.company_id,
      memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
    });

    for (const [, path] of COMPANY_PATHS) {
      const { model } = await openedAfterLoading(path);

      scene(
        { update, view },
        givenScene(model),
        expectScene(text(UNAVAILABLE_TEXT)).toBeAbsent(),
        expectScene(text(NO_COMPANY_TEXT)).toBeAbsent(),
      );
    }
  });

  test("所属が 0 件で現在の事業所が null の応答は、事業所の登録へ移す", async () => {
    answeredWith({ current_company_id: null, memberships: [] });

    const { commands } = await openedAfterLoading("/account");

    expect(commands).toMatchObject([{ name: LeaveToCompanySignup.name }]);
  });
});
