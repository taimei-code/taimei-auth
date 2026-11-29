import { expect, test } from "bun:test";
import { Option } from "effect";
import { fromString } from "foldkit/url";

import type * as Profile from "../../account/pages/Profile";
import { init, type Model } from "../account/main";
import type { AccountRoute } from "../account/route";

type Entry = Model["entry"];
type Screen = Extract<Entry, { _tag: "Ready" }>["screen"];

declare const profileModel: Profile.Model;
declare const profileRoute: Extract<AccountRoute, { _tag: "Profile" }>;
declare const sessionsRoute: Extract<AccountRoute, { _tag: "Sessions" }>;
declare const notFoundRoute: Extract<AccountRoute, { _tag: "NotFound" }>;

export const accepted = (): [ReadonlyArray<Entry>, ReadonlyArray<Screen>] => [
  [{ _tag: "Checking", route: profileRoute }],
  [
    { _tag: "Profile", route: profileRoute, model: profileModel },
    { _tag: "NotFound", route: notFoundRoute },
  ],
];

export const rejected = (): void => {
  // @ts-expect-error 読み込み中は route だけを持ち、page を持てない
  const checkingWithPage: Entry = { _tag: "Checking", route: profileRoute, model: profileModel };

  // @ts-expect-error プロフィールの画面は、別の route を持てない
  const mismatchedRoute: Screen = { _tag: "Profile", route: sessionsRoute, model: profileModel };

  // @ts-expect-error page を持つ route を、page の無い画面に載せられない
  const pageMissing: Screen = { _tag: "NotFound", route: profileRoute };

  // @ts-expect-error プロフィールの route は、page の model が無いと画面にならない
  const pageRequired: Screen = { _tag: "Profile", route: profileRoute };

  // @ts-expect-error route は読み込み中の entry か画面が持ち、Model に別の field としては置かない
  const separateRoute = (model: Model) => model.route;

  // @ts-expect-error page は画面が持ち、Model に別の field としては置かない
  const separatePage = (model: Model) => model.maybePage;

  void [checkingWithPage, mismatchedRoute, pageMissing, pageRequired, separateRoute, separatePage];
};

test("アカウント管理画面を開いた直後は、URL の route だけを持つ読み込み中である", () => {
  const { entry } = init(
    Option.getOrThrow(fromString("https://auth.taimei-code.com/account/sessions")),
  ).model;
  expect(entry).toMatchObject({ _tag: "Checking", route: { _tag: "Sessions" } });
});
