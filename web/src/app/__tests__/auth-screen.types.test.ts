import { expect, test } from "bun:test";
import { Option } from "effect";
import { fromString } from "foldkit/url";

import type * as MfaChallenge from "../../mfa/pages/MfaChallenge";
import { init, type Model } from "../auth/main";
import type { AuthRoute } from "../auth/route";

type Screen = Model["screen"];

declare const mfaModel: MfaChallenge.Model;
declare const mfaRoute: Extract<AuthRoute, { _tag: "MfaChallenge" }>;
declare const signInRoute: Extract<AuthRoute, { _tag: "SignIn" }>;
declare const companyRoute: Extract<AuthRoute, { _tag: "SignUpCompany" }>;
declare const notFoundRoute: Extract<AuthRoute, { _tag: "NotFound" }>;

export const accepted = (): ReadonlyArray<Screen> => [
  { _tag: "MfaChallenge", route: mfaRoute, model: mfaModel },
  { _tag: "NotFound", route: notFoundRoute },
];

export const rejected = (): void => {
  // @ts-expect-error MFA チャレンジの画面は、ログインの route を持てない
  const mismatchedRoute: Screen = { _tag: "MfaChallenge", route: signInRoute, model: mfaModel };

  // @ts-expect-error ログイン画面の page は、MFA チャレンジの page の model を持てない
  const mismatchedPage: Screen = { _tag: "SignInOrSignUp", route: signInRoute, model: mfaModel };

  // @ts-expect-error page を持つ route を、page の無い画面に載せられない
  const pageMissing: Screen = { _tag: "Error", route: companyRoute };

  // @ts-expect-error 事業所の登録の route は、page の model が無いと画面にならない
  const pageRequired: Screen = { _tag: "SignUpCompany", route: companyRoute };

  // @ts-expect-error page の無い route の画面は、page の model を持てない
  const pageNotAllowed: Screen = { _tag: "NotFound", route: notFoundRoute, model: mfaModel };

  // @ts-expect-error route は画面が持ち、Model に別の field としては置かない
  const separateRoute = (model: Model) => model.route;

  // @ts-expect-error page は画面が持ち、Model に別の field としては置かない
  const separatePage = (model: Model) => model.maybePage;

  void [
    mismatchedRoute,
    mismatchedPage,
    pageMissing,
    pageRequired,
    pageNotAllowed,
    separateRoute,
    separatePage,
  ];
};

test("MFA チャレンジの URL を開くと、その route と page の model を持つ 1 つの画面になる", () => {
  const { screen } = init(
    Option.getOrThrow(fromString("https://auth.taimei-code.com/auth/mfa")),
  ).model;
  expect(screen).toMatchObject({ _tag: "MfaChallenge", route: { _tag: "MfaChallenge" } });
});
