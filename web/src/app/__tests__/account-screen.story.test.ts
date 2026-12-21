import { describe, test } from "bun:test";
import { Deferred, Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";

import { AccountRoute } from "../account/route";
import { COMPANY_A } from "../../account/__tests__/company-memberships";
import { LoadCompanyStateOutcome } from "../../account/current-company";
import { runAccountAppAt, stateWithCurrent } from "./account-app-play";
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
});
