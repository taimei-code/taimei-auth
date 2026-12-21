import { expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Option } from "effect";
import type { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import {
  type CurrentCompanyModel,
  LoadCompanyState,
  LoadCompanyStateOutcome,
} from "../../account/current-company";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { AccountAppNoDeps } from "../account/main";
import { COMPANY_A } from "../../account/__tests__/company-memberships";
import { stateWithCurrent } from "./account-app-play";
import { AccountRoute } from "../account/route";

type Entry = Component.Model<typeof AccountAppNoDeps>["entry"];

declare const company: CurrentCompanyModel;

export const accepted = (): ReadonlyArray<Entry> => [
  { _tag: "Checking" },
  { _tag: "Ready", company },
];

export const rejected = (): void => {
  // @ts-expect-error 読み込み中は事業所の状態を持てない
  const checkingWithCompany: Entry = { _tag: "Checking", company };

  // @ts-expect-error 読み込みが済んだ entry は、事業所の状態が無いと作れない
  const readyWithoutCompany: Entry = { _tag: "Ready" };

  void [checkingWithCompany, readyWithoutCompany];
};

test("アカウント管理画面を開いた直後は、URL の route だけを持つ読み込み中である", async () => {
  const route = Option.getOrThrow(AccountRoute.parse("/account/sessions"));
  const opened = await runScoped(
    Effect.gen(function* () {
      const s = yield* Story.make(AccountAppNoDeps, { route });
      const { model } = s;
      s.resolve(LoadReleasedFeatures, NOTHING_RELEASED).resolve(
        LoadCompanyState,
        LoadCompanyStateOutcome.SucceededLoadCompanyState({ state: stateWithCurrent(COMPANY_A) }),
      );
      return model;
    }),
  );
  expect([opened.route, opened.entry]).toEqual([route, { _tag: "Checking" }]);
});
