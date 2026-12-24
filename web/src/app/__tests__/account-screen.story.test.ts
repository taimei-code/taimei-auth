import { describe, expect, test } from "bun:test";
import { Deferred, Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";

import { AccountRoute } from "../account/route";
import { COMPANY_A } from "../../account/__tests__/company-memberships";
import { LoadCompanyStateOutcome } from "../../account/current-company";
import { companiesApi } from "../../company/__tests__/companies-play";
import { SETTINGS_HEADING } from "../../company/__tests__/company-settings-play";
import { LIST_MEMBERS, MEMBERS_HEADING } from "../../membership/__tests__/members-play";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { runAccountAppAt, stateWithCurrent } from "./account-app-play";
import { MEMBERS_PATH, runCompaniesApp, SETTINGS_PATH } from "./account-companies-play";
import { STAND_IN_PAGE_LABELS } from "./account-stand-in-pages";

describe("アカウント管理画面の URL の替わり方", () => {
  test("読み込み中に URL が替わると、読み込みが済んだ時に新しい URL の画面を開く", async () => {
    const loaded = Deferred.makeUnsafe<LoadCompanyStateOutcome>();
    await runAccountAppAt(
      "/account",
      ({ play, router }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("status")).toExist();
          yield* router.navigate(AccountRoute.Sessions.href());
          yield* Deferred.succeed(
            loaded,
            LoadCompanyStateOutcome.SucceededLoadCompanyState({
              state: stateWithCurrent(COMPANY_A),
            }),
          );
          yield* play
            .expect(HtmlLocator.role("region", { name: STAND_IN_PAGE_LABELS.Sessions }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("region", { name: STAND_IN_PAGE_LABELS.Profile }))
            .toBeAbsent();
        }),
      { answers: { companyState: () => Deferred.await(loaded) } },
    );
  });

  test("メンバーの画面は、戻り先の query だけが違う URL へ移ると一覧を読み直し、同じ URL へは読み直さない", async () => {
    const withRedirect = `${MEMBERS_PATH}?service_name=taimei&redirect_url=https%3A%2F%2Fexample.com%2Fx`;
    const api = companiesApi();
    await runCompaniesApp(
      api,
      ({ play, router }) =>
        Effect.gen(function* () {
          const loadsAfterMovingTo = (url: string) =>
            router.navigate(url).pipe(
              Effect.andThen(play.expect(MEMBERS_HEADING).toExist()),
              Effect.andThen(arrived),
              Effect.map(() => api.countOf(LIST_MEMBERS)),
            );
          expect(yield* loadsAfterMovingTo(withRedirect)).toBe(1);
          expect(yield* loadsAfterMovingTo(MEMBERS_PATH)).toBe(2);
        }),
      { path: withRedirect },
    );
  });

  test("準備ができた後に別の画面へ移ると、前の画面を消して新しい画面の読み込みを始める", async () => {
    const api = companiesApi();
    await runCompaniesApp(
      api,
      ({ play, router }) =>
        Effect.gen(function* () {
          expect(api.countOf(LIST_MEMBERS)).toBe(0);
          yield* router.navigate(MEMBERS_PATH);
          yield* play.expect(SETTINGS_HEADING).toBeAbsent();
          yield* play.expect(MEMBERS_HEADING).toExist();
          yield* arrived;
          expect(api.countOf(LIST_MEMBERS)).toBe(1);
        }),
      { path: SETTINGS_PATH },
    );
  });
});
