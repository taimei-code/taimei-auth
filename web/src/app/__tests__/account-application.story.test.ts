import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Deferred, Effect, Exit, Option } from "effect";
import { Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, type Play, Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import {
  CurrentCompanyMessage,
  init as initCurrentCompany,
  LoadCompanyState,
  LoadCompanyStateOutcome,
  RefreshCompanyState,
} from "../../account/current-company";
import { PageOperations } from "../../account/page-operations";
import { SIGN_OUT_FAILED } from "../../auth/sign-out";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import type { OperatedPlay } from "../../shared/__tests__/mfa-screen";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { Submission } from "../../shared/submission";
import { AccountAppNoDeps, AccountMessage } from "../account/main";
import { ACCOUNT_PAGES } from "../account/pages";
import { AccountRoute } from "../account/route";
import { SIGNED_IN, whileBetterAuthAnswers } from "../../account/__tests__/better-auth-answers";
import { COMPANY_A, COMPANY_B } from "../../account/__tests__/company-memberships";
import {
  companiesApi,
  DELETE_OF_A,
  deletedCompany,
  MANAGED_COMPANY,
  JOINED_COMPANY,
  leaveButtonOf,
  leavePathOf,
  leftCompany,
  LEAVE,
  MEMBERSHIPS,
  membershipsAnswer,
  rowOf,
  SWITCH,
  whileSignedIn,
} from "../../company/__tests__/companies-play";
import { SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";
import {
  ENROLL,
  openScanStep,
  REGISTER_PASSKEY,
  REGISTRATION_OPTIONS_PATH,
  securityApi,
} from "../../account/__tests__/security-play";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import {
  installPasskeyBrowser,
  uninstallPasskeyBrowser,
} from "../../shared/__tests__/passkey-browser";
import { LeaveAfterAccountDeleted } from "../document-navigation";
import {
  CANCEL_DELETION,
  CONFIRM_DELETION,
  CORPORATE,
  DELETION_DIALOG,
  NOT_OWNER_TEXT,
  OPEN_DELETION,
  PERSONAL,
  SAVE,
  SETTINGS_HEADING,
  SETTINGS_NAME_INPUT,
  settleDeletionDialog,
} from "../../company/__tests__/company-settings-play";
import { INVITE } from "../../invitation/__tests__/member-invitations-play";
import {
  COMPANY_OPERATIONS,
  OPERATIONS_CHANGING_COMPANY,
  OPERATIONS_KEEPING_COMPANY,
  type OperationName,
  refreshCountOf,
  runCompaniesApp,
  SETTINGS_PATH,
  startHeld,
} from "./account-companies-play";
import {
  type AccountAppFakes,
  type AccountAppOpened,
  countOf,
  issuedTagsOf,
  runAccountAppAt,
  stateWithCurrent,
  untilIssued,
} from "./account-app-play";
import { STAND_IN_PAGE_LABELS } from "./account-stand-in-pages";

const logoutButton = HtmlLocator.role("button", { name: "ログアウト" });
const switcher = HtmlLocator.label("事業所を切り替え");
const standIn = (label: string) => HtmlLocator.role("region", { name: label });

describe("アカウント管理画面の入口の確認", () => {
  test("開いた直後は status を出し、プロフィールの見出しとログアウトのボタンを出さない", async () => {
    await runAccountAppAt(
      "/account",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("status")).toExist();
          yield* play.expect(standIn(STAND_IN_PAGE_LABELS.Profile)).toBeAbsent();
          yield* play.expect(logoutButton).toBeAbsent();
        }),
      { answers: { companyState: () => Effect.never } },
    );
  });

  test("開くと公開中の機能と事業状態を 1 回ずつ読み、公開中の機能を読むまでは何も公開していない", async () => {
    const opened = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.expect(logoutButton).toExist();
          return { issued: issuedTagsOf(issued), model: play.root.model() };
        }),
      { answers: { releasedFeatures: () => Effect.never } },
    );
    expect(opened.issued).toEqual(["LoadReleasedFeatures", "LoadCompanyState"]);
    expect(opened.model?.releasedFeatures).toEqual(NOTHING_RELEASED);
  });

  test("Unauthorized なら今の URL を戻り先にしてログイン画面へ移る", async () => {
    const issued = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("status")).toExist();
          return issuedTagsOf(issued);
        }),
      {
        answers: {
          companyState: () =>
            Effect.succeed(
              LoadCompanyStateOutcome.FailedLoadCompanyState({ failure: "Unauthorized" }),
            ),
        },
      },
    );
    expect(issued).toContain("LeaveToSignIn");
  });

  test("所属が 0 件なら事業所の登録へ移る", async () => {
    const issued = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("status")).toExist();
          return issuedTagsOf(issued);
        }),
      {
        answers: {
          companyState: () =>
            Effect.succeed(
              LoadCompanyStateOutcome.SucceededLoadCompanyState({
                state: { _tag: "NoCompany" },
              }),
            ),
        },
      },
    );
    expect(issued).toContain("LeaveToCompanySignup");
  });

  test("通信の失敗では移らずに画面を出す", async () => {
    const issued = await runAccountAppAt(
      "/account/sessions",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.expect(standIn(STAND_IN_PAGE_LABELS.Sessions)).toExist();
          yield* play.expect(logoutButton).toExist();
          return issuedTagsOf(issued);
        }),
      {
        answers: {
          companyState: () =>
            Effect.succeed(
              LoadCompanyStateOutcome.FailedLoadCompanyState({ failure: "Unexpected" }),
            ),
        },
      },
    );
    expect(issued).toEqual(["LoadReleasedFeatures", "LoadCompanyState"]);
  });
});

describe("枠の遷移とログアウト", () => {
  test("アカウント管理画面の中の link は履歴に積み、知らない path は document を読み直す", async () => {
    const moved = await runAccountAppAt("/account", ({ play, router, history }) =>
      Effect.gen(function* () {
        yield* play.expect(logoutButton).toExist();
        yield* router.navigate(AccountRoute.Connections.href());
        yield* play.expect(standIn(STAND_IN_PAGE_LABELS.Connections)).toExist();
        yield* router.navigate("/auth/");
        return { entries: history.entries(), loaded: history.loaded() };
      }),
    );
    expect(moved).toEqual({
      entries: ["/account", "/account/connections"],
      loaded: ["/auth/"],
    });
  });

  test("ログアウトに成功したら知らせを出さずに / へ document を置き換え、二重の click では 1 回だけ送る", async () => {
    const signedOut = Deferred.makeUnsafe<"signedOut" | "failed">();
    const issued = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.click(logoutButton);
          yield* play.expect(logoutButton).toHaveAttribute("aria-disabled", "true");
          yield* play.click(logoutButton);
          yield* play.expectIgnored();
          yield* Deferred.succeed(signedOut, "signedOut");
          yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent();
          yield* play.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
          return issued.filter(({ _tag }) => _tag === "SignOut" || _tag === "ReplaceDocument");
        }),
      { answers: { signOut: () => Deferred.await(signedOut) } },
    );
    expect(issued).toEqual([{ _tag: "SignOut" }, { _tag: "ReplaceDocument", href: "/" }]);
  });

  test("ログアウトに失敗したら、しばらくしてから再度試すよう知らせ、押し直せる", async () => {
    const signOuts = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.click(logoutButton);
          yield* play.expect(HtmlLocator.role("alertdialog", { name: SIGN_OUT_FAILED })).toExist();
          yield* play.click(logoutButton);
          return countOf(issued, "SignOut");
        }),
      { answers: { signOut: () => Effect.succeed("failed") } },
    );
    expect(signOuts).toBe(2);
  });
});

describe("アカウント管理画面の知らない path", () => {
  test("/account の下の知らない path は、既定のエラーの文言を出す", async () => {
    await runAccountAppAt("/account/no-such-page", ({ play }) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("エラーが発生しました")).toExist();
        yield* play.expect(logoutButton).toBeAbsent();
      }),
    );
  });
});

describe("まだ移していない page", () => {
  test("後のタスクが埋めるまで、枠の中に既定のエラーの文言を出す", async () => {
    await runAccountAppAt(
      "/account/members",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(logoutButton).toExist();
          yield* play
            .expect(Locator.inside(HtmlLocator.role("main"), HtmlLocator.role("alert")))
            .toHaveText(/エラーが発生しました/);
          yield* play.expect(HtmlLocator.role("main")).toHaveCount(1);
        }),
      { pages: ACCOUNT_PAGES },
    );
  });
});

const ANOTHER_PAGE_PATH = "/account/security";

const deletionButton = HtmlLocator.role("button", { name: "退会する" });

type Deletion = Readonly<{
  deleting: ReadonlyArray<Locator.Locator>;
  fakes: AccountAppFakes;
  answer: () => void;
  whileSignedIn: <A>(run: () => Promise<A>) => Promise<A>;
}>;

const dialog = HtmlLocator.role("dialog");

describe("dialog を開いたまま page が替わる", () => {
  test("退会の dialog を開いたまま別の画面へ URL が替わると、その dialog の資源を放す", async () => {
    await whileBetterAuthAnswers(SIGNED_IN, () =>
      runAccountAppAt(
        "/account",
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.click(deletionButton);
            yield* play.expect(dialog).toExist();
            yield* router.navigate(ANOTHER_PAGE_PATH);
            yield* play.expect(dialog).toBeAbsent();
            yield* play.expect(Locator.attr("data-dialog-backdrop")).toBeAbsent();
            yield* play.expect(logoutButton).toExist();
          }),
        { pages: ACCOUNT_PAGES },
      ),
    );
  });
});

const profileDeletion = (): Deletion => {
  const answered = Promise.withResolvers<Response>();
  return {
    deleting: [deletionButton, HtmlLocator.role("button", { name: "退会を確定する" })],
    fakes: { deleteAccountAnswer: () => answered.promise },
    answer: () => answered.resolve(Response.json({ ok: true })),
    whileSignedIn: (run) => whileBetterAuthAnswers(SIGNED_IN, run),
  };
};

const lastMembershipLeft = (): Deletion => {
  const api = companiesApi();
  const held = api.hold(leavePathOf(MANAGED_COMPANY));
  return {
    deleting: [leaveButtonOf(MANAGED_COMPANY)],
    fakes: { spaHttpClient: api.layer },
    answer: () => held[0]?.(leftCompany(true)),
    whileSignedIn: (run) => runScoped(whileSignedIn(Effect.promise(run))),
  };
};

const lastCompanyDeleted = (): Deletion => {
  const api = companiesApi();
  const held = api.hold(DELETE_OF_A);
  return {
    deleting: [OPEN_DELETION, CONFIRM_DELETION],
    fakes: { spaHttpClient: api.layer },
    answer: () => held[0]?.(deletedCompany(true)),
    whileSignedIn: (run) => runScoped(whileSignedIn(Effect.promise(run))),
  };
};

describe("退会した後の遷移", () => {
  test.each([
    { label: "プロフィールで退会した", path: "/account", arrange: profileDeletion },
    { label: "最後の所属から抜けた", path: "/account/companies", arrange: lastMembershipLeft },
    { label: "最後の事業所を削除した", path: SETTINGS_PATH, arrange: lastCompanyDeleted },
  ])("$label 後は、その画面のままでも別の画面へ移った後でも、application が退会の後のログイン画面へ document を置き換える", async ({
    path,
    arrange,
  }) => {
    for (const shownPath of [path, ANOTHER_PAGE_PATH]) {
      const { deleting, fakes, answer, whileSignedIn: signedIn } = arrange();
      const left = await signedIn(() =>
        runAccountAppAt(
          path,
          ({ play, router, issued }) =>
            Effect.gen(function* () {
              yield* arrived;
              for (const button of deleting) {
                yield* play.click(button);
                yield* arrived;
              }
              yield* router.navigate(shownPath);
              yield* play.expect(logoutButton).toExist();
              const before = countOf(issued, "LeaveAfterAccountDeleted");
              answer();
              yield* untilIssued(issued, "LeaveAfterAccountDeleted");
              yield* play.expect(logoutButton).toExist();
              return [before, countOf(issued, "LeaveAfterAccountDeleted")];
            }),
          { ...fakes, pages: ACCOUNT_PAGES },
        ),
      );
      expect(left).toEqual([0, 1]);
    }
  });

  test("アカウントが消えた知らせを受けると、LeaveAfterAccountDeleted を 1 つだけ返す", async () => {
    await runScoped(
      Effect.map(Story.make(AccountAppNoDeps, { route: AccountRoute.Security() }), (s) => {
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED)
          .resolve(
            LoadCompanyState,
            LoadCompanyStateOutcome.FailedLoadCompanyState({ failure: "Unexpected" }),
          )
          .send(AccountMessage.DeletedAccount())
          .expectExact(LeaveAfterAccountDeleted)
          .resolve(LeaveAfterAccountDeleted, Component.noop);
      }),
    );
  });
});

const AFTER_MOVING_FAILED =
  "画面を移動しましたが、表示の更新に失敗しました。ページを再読み込みしてください。";

const settled = ({ play }: AccountAppOpened) =>
  arrived.pipe(
    Effect.andThen(play.expect(logoutButton).toExist()),
    Effect.andThen(arrived),
    Effect.andThen(play.expect(logoutButton).toExist()),
  );

const COMPANIES_HEADING = HtmlLocator.role("heading", { name: "所属事業所" });

const moveToAnotherPage = ({ play, router }: AccountAppOpened) =>
  router
    .navigate(ANOTHER_PAGE_PATH)
    .pipe(
      Effect.andThen(play.expect(COMPANIES_HEADING).toBeAbsent()),
      Effect.andThen(play.expect(SETTINGS_HEADING).toBeAbsent()),
      Effect.andThen(play.expect(INVITE).toBeAbsent()),
    );

const afterAnswer = (
  name: OperationName,
  leftPage: boolean,
  answer: (succeeded: () => Response) => Response,
) => {
  const api = companiesApi();
  const { path, succeeded, doneText } = COMPANY_OPERATIONS[name];
  return runCompaniesApp(
    api,
    (opened) =>
      Effect.gen(function* () {
        const { play } = opened;
        const held = yield* startHeld(opened, api, name);
        if (leftPage) {
          yield* moveToAnotherPage(opened);
        }
        held[0]?.(answer(succeeded));
        yield* settled(opened);
        const noticed = yield* Effect.exit(play.expect(Locator.text(doneText)).toExist());
        return { refreshes: refreshCountOf(api), noticed: Exit.isSuccess(noticed) };
      }),
    { path },
  );
};

describe("事業所を変える操作の後の、事業所の状態の読み直し", () => {
  test.each(
    OPERATIONS_CHANGING_COMPANY,
  )("%s の成功は、page を開いたままなら 1 回読み直して完了を知らせ、離れた後なら 1 回読み直して知らせない", async (name) => {
    const succeeded = (response: () => Response) => response();
    expect([
      await afterAnswer(name, false, succeeded),
      await afterAnswer(name, true, succeeded),
    ]).toEqual([
      { refreshes: 1, noticed: true },
      { refreshes: 1, noticed: false },
    ]);
  });

  test.each(
    OPERATIONS_CHANGING_COMPANY,
  )("%s の失敗が page を離れた後に届いても、読み直さない", async (name) => {
    const failed = () => new Response(null, { status: 500 });
    expect(await afterAnswer(name, true, failed)).toEqual({ refreshes: 0, noticed: false });
  });

  test.each(
    OPERATIONS_KEEPING_COMPANY,
  )("%s の成功は、page を開いたままなら完了を知らせ、離れた後なら知らせず、どちらも読み直さない", async (name) => {
    const succeeded = (response: () => Response) => response();
    expect([
      await afterAnswer(name, false, succeeded),
      await afterAnswer(name, true, succeeded),
    ]).toEqual([
      { refreshes: 0, noticed: true },
      { refreshes: 0, noticed: false },
    ]);
  });

  test("抜けると追加を続けて送ってから page を離れ、抜けるの成功の後に追加が失敗しても、読み直しを 1 つ出す", async () => {
    const api = companiesApi();
    await runCompaniesApp(api, (opened) =>
      Effect.gen(function* () {
        const leave = yield* startHeld(opened, api, "leave");
        const addition = yield* startHeld(opened, api, "addition");
        yield* moveToAnotherPage(opened);
        leave[0]?.(leftCompany());
        yield* settled(opened);
        addition[0]?.(new Response(null, { status: 500 }));
        yield* settled(opened);
        expect(refreshCountOf(api)).toBe(1);
      }),
    );
  });

  test("page を離れた後の読み直しが失敗すると、画面を移動したが表示の更新に失敗した旨を知らせる", async () => {
    const api = companiesApi();
    await runCompaniesApp(api, (opened) =>
      Effect.gen(function* () {
        const { play } = opened;
        const held = yield* startHeld(opened, api, "leave");
        yield* moveToAnotherPage(opened);
        api.answerWith(MEMBERSHIPS, () => new Response(null, { status: 500 }));
        held[0]?.(leftCompany());
        yield* settled(opened);
        yield* play.expect(Locator.text(AFTER_MOVING_FAILED)).toExist();
      }),
    );
  });

  test.each([
    ["leave", false],
    ["leave", true],
    ["deletion", false],
    ["deletion", true],
  ] as const)("最後の所属が消える %s の後は、事業所の状態を読み直さない (page を離れた後: %s)", async (name, leftPage) => {
    const api = companiesApi();
    await runCompaniesApp(
      api,
      (opened) =>
        Effect.gen(function* () {
          const held = yield* startHeld(opened, api, name);
          if (leftPage) {
            yield* moveToAnotherPage(opened);
          }
          held[0]?.(leftCompany(true));
          yield* untilIssued(opened.issued, "LeaveAfterAccountDeleted");
          yield* settled(opened);
          expect(refreshCountOf(api)).toBe(0);
        }),
      { path: COMPANY_OPERATIONS[name].path },
    );
  });
});

describe("事業所を変える操作の応答が、page を離れた後に届く", () => {
  test("事業所から抜けるの成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す", async () => {
    const api = companiesApi();
    await runCompaniesApp(api, (opened) =>
      Effect.gen(function* () {
        const held = yield* startHeld(opened, api, "leave");
        yield* moveToAnotherPage(opened);
        expect(refreshCountOf(api)).toBe(0);
        held[0]?.(leftCompany());
        yield* settled(opened);
        expect(refreshCountOf(api)).toBe(1);
      }),
    );
  });

  test("事業所設定の保存の成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す", async () => {
    expect(await afterAnswer("save", true, (succeeded) => succeeded())).toEqual({
      refreshes: 1,
      noticed: false,
    });
  });

  test("事業所の削除の失敗が、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない", async () => {
    expect(await afterAnswer("deletion", true, () => refused(403, "Forbidden"))).toEqual({
      refreshes: 0,
      noticed: false,
    });
  });

  test("自分の user id の読み取りが、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない", async () => {
    const api = companiesApi();
    const session = Promise.withResolvers<Response>();
    await runScoped(
      answeringFetchWith(() => session.promise).pipe(
        Effect.andThen(
          Effect.promise(() =>
            runAccountAppAt(
              "/account/companies",
              ({ play, router }) =>
                Effect.gen(function* () {
                  yield* arrived;
                  yield* play.expect(LEAVE).toHaveCount(2);
                  yield* router.navigate(ANOTHER_PAGE_PATH);
                  yield* play.expect(COMPANIES_HEADING).toBeAbsent();
                  session.resolve(Response.json({ user: { id: SELF_USER_ID } }));
                  yield* arrived;
                  yield* play.expect(logoutButton).toExist();
                  yield* arrived;
                  expect(refreshCountOf(api)).toBe(0);
                }),
              { pages: ACCOUNT_PAGES, spaHttpClient: api.layer },
            ),
          ),
        ),
      ),
    );
  });
});

describe("事業所から抜けた後の読み直しまで", () => {
  test("離脱が成功してから読み直しが済むまで「抜ける」を押せず、読み直しが失敗すると押せる", async () => {
    const api = companiesApi();
    await runCompaniesApp(api, ({ play }) =>
      Effect.gen(function* () {
        const refreshed = api.hold(MEMBERSHIPS);
        yield* play.click(leaveButtonOf(MANAGED_COMPANY));
        yield* arrived;
        expect(refreshCountOf(api)).toBe(1);
        yield* play.expect(leaveButtonOf(COMPANY_A)).toHaveAttribute("aria-disabled", "true");
        refreshed[0]?.(new Response(null, { status: 500 }));
        yield* arrived;
        yield* play.expect(leaveButtonOf(COMPANY_A)).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("読み直しで抜けた行が消えると、残った行の「抜ける」と「切替」を押せる", async () => {
    const api = companiesApi();
    api.answerWith(MEMBERSHIPS, () =>
      membershipsAnswer(COMPANY_A, [MANAGED_COMPANY, COMPANY_A, JOINED_COMPANY]),
    );
    await runCompaniesApp(api, ({ play }) =>
      Effect.gen(function* () {
        api.answerWith(MEMBERSHIPS, () =>
          membershipsAnswer(COMPANY_A, [COMPANY_A, JOINED_COMPANY]),
        );
        yield* play.click(leaveButtonOf(MANAGED_COMPANY));
        yield* arrived;
        yield* arrived;
        yield* play.expect(rowOf(MANAGED_COMPANY)).toBeAbsent();
        for (const remaining of [
          leaveButtonOf(COMPANY_A),
          leaveButtonOf(JOINED_COMPANY),
          Locator.inside(rowOf(JOINED_COMPANY), SWITCH),
        ]) {
          yield* play.expect(remaining).toHaveAttributes(ENABLED);
        }
      }),
    );
  });
});

const remainsOnB = () => membershipsAnswer(MANAGED_COMPANY, [MANAGED_COMPANY]);

const afterDeletingA = <A, E>(
  body: (opened: AccountAppOpened) => Effect.Effect<A, E>,
  refreshed: () => Response = remainsOnB,
) => {
  const api = companiesApi();
  return runCompaniesApp(
    api,
    (opened) =>
      Effect.gen(function* () {
        const held = yield* startHeld(opened, api, "deletion");
        api.answerWith(MEMBERSHIPS, refreshed);
        held[0]?.(deletedCompany());
        yield* settled(opened);
        expect(refreshCountOf(api)).toBe(1);
        return yield* body(opened);
      }),
    { path: SETTINGS_PATH },
  );
};

describe("所属が残る事業所の削除の後", () => {
  test("所属が残る事業所の削除の後は、一覧へ移り事業所の状態を読み直す", async () => {
    await afterDeletingA(({ play, history }) =>
      Effect.gen(function* () {
        expect(history.entries()).toEqual([SETTINGS_PATH, "/account/companies"]);
        yield* play.expect(DELETION_DIALOG).toBeAbsent();
        yield* play.expect(COMPANIES_HEADING).toExist();
        yield* play.expect(rowOf(MANAGED_COMPANY)).toExist();
        yield* play.expect(rowOf(COMPANY_A)).toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "「事業所A」を削除しました。" }))
          .toExist();
      }),
    );
  });

  test("所属が残る事業所の削除の後に URL が替わって画面が替わると、見出しへの focus を 1 回だけ出し、その後の移動では出さない", async () => {
    await afterDeletingA(({ play, router }) =>
      Effect.gen(function* () {
        yield* play.expect(COMPANIES_HEADING).toBeFocused();
        yield* play.focus(logoutButton);
        yield* router.navigate(ANOTHER_PAGE_PATH);
        yield* play.expect(COMPANIES_HEADING).toBeAbsent();
        yield* router.navigate("/account/companies");
        yield* play.expect(COMPANIES_HEADING).toExist();
        yield* play.expect(logoutButton).toBeFocused();
      }),
    );
  });

  test("所属が残る事業所の削除の後に一覧でない page へ URL が替わると、その後に一覧を開いても見出しへの focus を出さない", async () => {
    await runScoped(
      Effect.map(Story.make(AccountAppNoDeps, { route: AccountRoute.CompanySettings() }), (s) => {
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED)
          .resolve(
            LoadCompanyState,
            LoadCompanyStateOutcome.FailedLoadCompanyState({ failure: "Unexpected" }),
          )
          .send(AccountMessage.DeletedCompanyPage({ companyName: COMPANY_A.companyName }))
          .resolve(Router.Push, "blocked")
          .resolve(
            RefreshCompanyState,
            CurrentCompanyMessage.SucceededRefreshCompanyState({
              refreshNumber: 1,
              state: { _tag: "Unavailable", failure: "Unexpected" },
              maybeDoneText: Option.none(),
            }),
          );
        expect(s.model.focusesCompaniesTitle).toBe(true);
        s.send(AccountMessage.ChangedRoute({ route: AccountRoute.Security() }));
        s.send(AccountMessage.ChangedRoute({ route: AccountRoute.Companies() }));
        expect(s.model.focusesCompaniesTitle).toBe(false);
      }),
    );
  });

  test("事業所の削除の後の読み直しが失敗すると、削除したが表示の更新に失敗した旨を知らせる", async () => {
    await afterDeletingA(
      ({ play }) =>
        Effect.gen(function* () {
          yield* play
            .expect(
              Locator.text(
                "事業所を削除しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
              ),
            )
            .toExist();
          yield* play.expect(COMPANIES_HEADING).toExist();
        }),
      () => new Response(null, { status: 500 }),
    );
  });

  test("一覧へ移った直後に「戻る」で事業所設定へ戻ると、残った事業所の設定になる", async () => {
    await afterDeletingA(({ play, router }) =>
      Effect.gen(function* () {
        yield* router.back;
        yield* play.expect(Locator.text(NOT_OWNER_TEXT)).toExist();
        yield* play.expect(DELETION_DIALOG).toBeAbsent();
      }),
    );
  });
});

describe("page から頼まれる事業所の操作", () => {
  test("一覧の切替を押すと、現在の事業所の切り替えを送る", async () => {
    const api = companiesApi();
    const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
    const rowSpinner = Locator.inside(rowOf(MANAGED_COMPANY), Locator.className("animate-spin"));
    await runCompaniesApp(
      api,
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.click(Locator.inside(rowOf(MANAGED_COMPANY), SWITCH));
          yield* play.expect(rowSpinner).toExist();
          yield* Deferred.succeed(switched, CurrentCompanyMessage.SucceededSwitchCompany());
          yield* arrived;
          expect(issued.filter(({ _tag }) => _tag === "SwitchCompany")).toEqual([
            { _tag: "SwitchCompany", companyId: MANAGED_COMPANY.companyId },
          ]);
          expect(refreshCountOf(api)).toBe(1);
        }),
      { answers: { switchCompany: () => Deferred.await(switched) } },
    );
  });

  test("古い読み直しの結果でも、操作の完了は通知する", async () => {
    const api = companiesApi();
    await runCompaniesApp(api, ({ play }) =>
      Effect.gen(function* () {
        const refreshes = api.hold(MEMBERSHIPS);
        for (const doneText of ["1 回目の完了", "2 回目の完了"]) {
          play.root.send(
            AccountMessage.UpdatedCompanyStatePage({
              texts: { maybeDoneText: Option.some(doneText), actionText: "事業所を作成しました" },
            }),
          );
          yield* arrived;
        }
        const answered = () => membershipsAnswer(COMPANY_A, [COMPANY_A]);
        refreshes[1]?.(answered());
        yield* arrived;
        yield* play.expect(Locator.text("2 回目の完了")).toExist();
        yield* play.expect(Locator.text("1 回目の完了")).toBeAbsent();
        refreshes[0]?.(membershipsAnswer(MANAGED_COMPANY, [MANAGED_COMPANY]));
        yield* arrived;
        yield* play.expect(Locator.text("1 回目の完了")).toExist();
        yield* play.expect(rowOf(MANAGED_COMPANY)).toBeAbsent();
      }),
    );
  });
});

const ANOTHER_OWNED = { ...MANAGED_COMPANY, role: "OWNER" } as const;

const settingsAfterRefresh = (
  refreshed: () => Response,
  prepare: (opened: AccountAppOpened) => Effect.Effect<void, Play.StepError>,
  body: (opened: AccountAppOpened) => Effect.Effect<void, Play.StepError>,
) => {
  const api = companiesApi();
  return runCompaniesApp(
    api,
    (opened) =>
      Effect.gen(function* () {
        yield* prepare(opened);
        api.answerWith(MEMBERSHIPS, refreshed);
        opened.play.root.send(
          AccountMessage.UpdatedCompanyStatePage({
            texts: { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" },
          }),
        );
        yield* settled(opened);
        yield* body(opened);
      }),
    { path: SETTINGS_PATH },
  );
};

describe("事業所の状態の読み直しと事業所設定の画面", () => {
  test("読み直しで現在の事業所が変わると、事業所設定の画面を新しい事業所の値で入れ直す", async () => {
    await settingsAfterRefresh(
      () => membershipsAnswer(ANOTHER_OWNED, [COMPANY_A, ANOTHER_OWNED]),
      ({ play }) => play.type(SETTINGS_NAME_INPUT, "書きかけの名前"),
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(SETTINGS_NAME_INPUT).toHaveValue(ANOTHER_OWNED.companyName);
          yield* play.expect(PERSONAL).toBeChecked();
          yield* play.expect(CORPORATE).toBeChecked(false);
        }),
    );
  });

  test("保存の応答の前に page を離れて戻った後に応答が届くと、触っていない入力欄は新しい名前になり、次の保存は新しい名前を送る", async () => {
    const api = companiesApi();
    const renamedA = { ...COMPANY_A, companyName: "事業所A2" };
    await runCompaniesApp(
      api,
      (opened) =>
        Effect.gen(function* () {
          const { play, router } = opened;
          yield* play.type(SETTINGS_NAME_INPUT, renamedA.companyName);
          const held = yield* startHeld(opened, api, "save");
          yield* moveToAnotherPage(opened);
          yield* router.navigate(SETTINGS_PATH);
          yield* play.expect(SETTINGS_NAME_INPUT).toHaveValue(COMPANY_A.companyName);
          api.answerWith(MEMBERSHIPS, () => membershipsAnswer(renamedA, [renamedA]));
          held[0]?.(COMPANY_OPERATIONS.save.succeeded());
          yield* settled(opened);
          yield* play.expect(SETTINGS_NAME_INPUT).toHaveValue(renamedA.companyName);
          yield* play.click(PERSONAL);
          yield* play.click(SAVE);
          yield* arrived;
          expect(api.bodyOf(COMPANY_OPERATIONS.save.request)).toEqual({
            name: renamedA.companyName,
            org_code: "PERSONAL",
          });
        }),
      { path: SETTINGS_PATH },
    );
  });

  test("読み直しで現在の事業所の名前だけが変わっても、事業所設定の page の状態をそのまま保つ。保存の後の読み直しで、開いている削除の dialog と focus を失わない", async () => {
    const renamedA = { ...COMPANY_A, companyName: "事業所A2" };
    await settingsAfterRefresh(
      () => membershipsAnswer(renamedA, [renamedA, MANAGED_COMPANY]),
      ({ play }) =>
        play
          .type(SETTINGS_NAME_INPUT, "書きかけの名前")
          .pipe(Effect.andThen(play.click(OPEN_DELETION))),
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(DELETION_DIALOG).toExist();
          yield* play
            .expect(Locator.text("「事業所A2」を削除します。この操作は元に戻せません。"))
            .toExist();
          yield* play.click(CANCEL_DELETION);
          yield* play.expect(SETTINGS_NAME_INPUT).toHaveValue("書きかけの名前");
        }),
    );
  });

  test("事業所設定の page で、現在の事業所が同じまま役割だけが OWNER から ADMIN になる読み直しが届くと、オーナーのみの案内が出て事業所名の入力欄が無くなる", async () => {
    const demotedA = { ...COMPANY_A, role: "ADMIN" } as const;
    await settingsAfterRefresh(
      () => membershipsAnswer(demotedA, [demotedA, MANAGED_COMPANY]),
      ({ play }) => play.expect(SETTINGS_NAME_INPUT).toExist(),
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(Locator.text(NOT_OWNER_TEXT)).toExist();
          yield* play.expect(SETTINGS_NAME_INPUT).toBeAbsent();
        }),
    );
  });

  test("削除の dialog を開いているだけで URL が替わっても、事業所の状態を読み直さない", async () => {
    const api = companiesApi();
    await runCompaniesApp(
      api,
      (opened) =>
        Effect.gen(function* () {
          yield* opened.play.click(OPEN_DELETION);
          yield* opened.play.expect(DELETION_DIALOG).toExist();
          yield* moveToAnotherPage(opened);
          yield* settled(opened);
          yield* opened.play.expect(DELETION_DIALOG).toBeAbsent();
          expect(refreshCountOf(api)).toBe(0);
        }),
      { path: SETTINGS_PATH },
    );
  });
});

describe("事業所の設定の送信中の切り替え", () => {
  const switchToB = AccountMessage.SelectedCompany({ companyId: MANAGED_COMPANY.companyId });

  const switchesAfter = (
    name: "save" | "deletion",
    steps: (
      opened: AccountAppOpened,
      held: Array<(response: Response) => void>,
    ) => Effect.Effect<void, Play.StepError>,
  ) => {
    const api = companiesApi();
    return runCompaniesApp(
      api,
      (opened) =>
        Effect.gen(function* () {
          const held = yield* startHeld(opened, api, name);
          yield* steps(opened, held);
          opened.play.root.send(switchToB);
          yield* settled(opened);
          return countOf(opened.issued, "SwitchCompany");
        }),
      { path: SETTINGS_PATH },
    );
  };

  test("保存の送信中は枠の select を止め、選ばれても切り替えを送らない", async () => {
    expect(await switchesAfter("save", ({ play }) => play.expect(switcher).toBeDisabled())).toBe(0);
  });

  test("枠の切り替えが済むまでは、保存と削除のボタンを押せない", async () => {
    await runCompaniesApp(
      companiesApi(),
      ({ play }) =>
        Effect.gen(function* () {
          play.root.send(switchToB);
          for (const blocked of [SAVE, OPEN_DELETION]) {
            yield* play.expect(blocked).toHaveAttribute("aria-disabled", "true");
          }
        }),
      { path: SETTINGS_PATH, answers: { switchCompany: () => Effect.never } },
    );
  });

  test("削除の送信中は、枠で選ばれても切り替えを送らない", async () => {
    expect(await switchesAfter("deletion", () => Effect.void)).toBe(0);
  });

  test("削除が拒まれて dialog が閉じる animation の間は、枠で選ばれても切り替えを送らず、閉じ切ると送る", async () => {
    expect(
      await switchesAfter("deletion", (opened, held) =>
        Effect.gen(function* () {
          held[0]?.(refused(403, "Forbidden"));
          yield* settled(opened);
          yield* opened.play.expect(DELETION_DIALOG).toBeAbsent();
          opened.play.root.send(switchToB);
          yield* settled(opened);
          expect(countOf(opened.issued, "SwitchCompany")).toBe(0);
          yield* settleDeletionDialog(opened.play.root);
          yield* opened.play.expect(switcher).toHaveAttributes(ENABLED);
        }),
      ),
    ).toBe(1);
  });

  const saved = (opened: AccountAppOpened, held: Array<(response: Response) => void>) =>
    Effect.gen(function* () {
      held[0]?.(COMPANY_OPERATIONS.save.succeeded());
      yield* settled(opened);
      yield* opened.play.expect(Locator.text(COMPANY_OPERATIONS.save.doneText)).toExist();
    });

  test("保存の送信中に別の事業所を選んでも、保存の成功が届けば完了を通知する", async () => {
    expect(
      await switchesAfter("save", (opened, held) => {
        opened.play.root.send(switchToB);
        return Effect.andThen(
          saved(opened, held),
          Effect.sync(() => expect(countOf(opened.issued, "SwitchCompany")).toBe(0)),
        );
      }),
    ).toBe(1);
  });

  test("保存の成功が届いた後は、枠の select で別の事業所を選ぶと切り替えを送る", async () => {
    expect(await switchesAfter("save", saved)).toBe(1);
  });
});

describe("現在の事業所の切り替え", () => {
  test("枠で別の事業所を選ぶと切り替えを 1 回だけ送り、成功の後に事業所の状態を読み直す", async () => {
    const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
    const issued = await runAccountAppAt(
      "/account",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* play.expect(switcher).toBeDisabled();
          yield* play.change(switcher, COMPANY_B.companyId).pipe(Effect.ignore);
          yield* Deferred.succeed(switched, CurrentCompanyMessage.SucceededSwitchCompany());
          yield* play.expect(switcher).toHaveAttributes(ENABLED);
          return issued.filter(
            ({ _tag }) => _tag === "SwitchCompany" || _tag === "RefreshCompanyState",
          );
        }),
      { answers: { switchCompany: () => Deferred.await(switched) } },
    );
    expect(issued).toEqual([
      { _tag: "SwitchCompany", companyId: COMPANY_B.companyId },
      { _tag: "RefreshCompanyState", refreshNumber: 1 },
    ]);
  });

  test("読み直しで現在の事業所が変わると公開中の機能を読み直し、変わらなければ読み直さない", async () => {
    const reloadsAfterRefreshTo = (current: typeof COMPANY_A | typeof COMPANY_B) =>
      runAccountAppAt(
        "/account",
        ({ play, issued }) =>
          Effect.gen(function* () {
            yield* play.change(switcher, COMPANY_B.companyId);
            yield* play.expect(switcher).toHaveAttributes(ENABLED);
            return countOf(issued, "LoadReleasedFeatures");
          }),
        {
          answers: {
            refreshCompanyState: (refreshNumber) =>
              Effect.succeed(
                CurrentCompanyMessage.SucceededRefreshCompanyState({
                  refreshNumber,
                  state: stateWithCurrent(current),
                  maybeDoneText: Option.none(),
                }),
              ),
          },
        },
      );
    expect([
      await reloadsAfterRefreshTo(COMPANY_B),
      await reloadsAfterRefreshTo(COMPANY_A),
    ]).toEqual([2, 1]);
  });

  test("今の事業所を選んでも切り替えを送らない", async () => {
    const issued = await runAccountAppAt("/account", ({ play, issued }) =>
      Effect.gen(function* () {
        yield* play.change(switcher, COMPANY_A.companyId);
        return issuedTagsOf(issued);
      }),
    );
    expect(issued).not.toContain("SwitchCompany");
  });

  test("読み直しが失敗すると、再読み込みの案内を出す", async () => {
    await runAccountAppAt(
      "/account",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* play.expect(HtmlLocator.role("alertdialog", { name: /再読み込み/ })).toExist();
        }),
      {
        answers: {
          refreshCompanyState: (refreshNumber) =>
            Effect.succeed(
              CurrentCompanyMessage.FailedRefreshCompanyState({
                refreshNumber,
                failure: "Unexpected",
                actionText: "事業所を切り替えました",
              }),
            ),
        },
      },
    );
  });

  test("切り替えが拒まれると、切り替えられなかった旨を通知する", async () => {
    await runAccountAppAt(
      "/account",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* play
            .expect(HtmlLocator.role("alertdialog", { name: "事業所を切り替えられませんでした。" }))
            .toExist();
        }),
      {
        answers: {
          switchCompany: () =>
            Effect.succeed(CurrentCompanyMessage.FailedSwitchCompany({ failure: "Forbidden" })),
        },
      },
    );
  });
});

describe("枠を描かない画面の通知", () => {
  test("切り替えの途中に知らない path へ移っても、切り替えの失敗の通知をその場で出す", async () => {
    const switched = Deferred.makeUnsafe<CurrentCompanyMessage>();
    await runAccountAppAt(
      "/account",
      ({ play, router }) =>
        Effect.gen(function* () {
          yield* play.change(switcher, COMPANY_B.companyId);
          yield* router.navigate("/account/no-such-page");
          yield* play.expect(Locator.text("エラーが発生しました")).toExist();
          yield* Deferred.succeed(
            switched,
            CurrentCompanyMessage.FailedSwitchCompany({ failure: "Forbidden" }),
          );
          yield* play
            .expect(HtmlLocator.role("alertdialog", { name: "事業所を切り替えられませんでした。" }))
            .toExist();
        }),
      { answers: { switchCompany: () => Deferred.await(switched) } },
    );
  });
});

describe("現在の事業所の session の切れた操作", () => {
  test("切り替えと読み直しが Unauthorized を受けると、今の URL を戻り先にしてログイン画面へ移る", async () => {
    const leftAfter = (answers: Parameters<typeof runAccountAppAt>[2]) =>
      runAccountAppAt(
        "/account",
        ({ play, issued }) =>
          Effect.gen(function* () {
            yield* play.change(switcher, COMPANY_B.companyId);
            yield* play.expect(switcher).toHaveAttributes(ENABLED);
            return countOf(issued, "LeaveToSignIn");
          }),
        answers,
      );
    expect([
      await leftAfter({
        answers: {
          switchCompany: () =>
            Effect.succeed(CurrentCompanyMessage.FailedSwitchCompany({ failure: "Unauthorized" })),
        },
      }),
      await leftAfter({
        answers: {
          refreshCompanyState: (refreshNumber) =>
            Effect.succeed(
              CurrentCompanyMessage.FailedRefreshCompanyState({
                refreshNumber,
                failure: "Unauthorized",
                actionText: "事業所を切り替えました",
              }),
            ),
        },
      }),
    ]).toEqual([1, 1]);
  });
});

const SIDEBAR_LINKS: Array<{ name: string; path: string }> = [
  { name: "所属事業所", path: "/account/companies" },
  { name: "メンバー", path: "/account/members" },
  { name: "事業所設定", path: "/account/company-settings" },
  { name: "プロフィール", path: "/account" },
  { name: "セキュリティ", path: "/account/security" },
  { name: "セッション", path: "/account/sessions" },
  { name: "連携アカウント", path: "/account/connections" },
];

const BASE_LINK_CLASSES = [
  "flex",
  "items-center",
  "gap-2",
  "rounded-md",
  "px-3",
  "py-2",
  "text-sm",
  "font-medium",
  "text-muted-foreground",
  "transition-colors",
  "hover:bg-accent",
  "hover:text-accent-foreground",
  "[&_svg]:size-4",
];

const CURRENT_LINK_CLASSES = [
  ...BASE_LINK_CLASSES,
  "bg-accent",
  "font-semibold",
  "text-accent-foreground",
];

const VARIANT = /^data-\[([a-z-]+)\]:(.+)$/;

const appliedClasses = (node: Locator.Node): string[] =>
  (node.attrs?.["class"] ?? "")
    .split(" ")
    .filter((token) => token !== "")
    .flatMap((token) => {
      const variant = VARIANT.exec(token);
      if (variant === null) {
        return [token];
      }
      const [, key, utility] = variant;
      return node.attrs?.[`data-${key}`] !== undefined && utility !== undefined ? [utility] : [];
    })
    .sort();

const sidebarSceneAt = (path: string) =>
  Effect.gen(function* () {
    const route = Option.getOrThrow(AccountRoute.parse(path));
    const s = yield* HtmlScene.make(AccountAppNoDeps, { route });
    return s.given(
      {
        route,
        entry: { _tag: "Ready", company: initCurrentCompany(stateWithCurrent(COMPANY_A)) },
        signOut: Submission.Idle(),
        releasedFeatures: NOTHING_RELEASED,
        focusesCompaniesTitle: false,
      },
      {},
      [[PageOperations, { isCompanyChanging: false, isPageOperating: false }]],
    );
  });

const navigation = HtmlLocator.role("navigation", { name: "アカウントのメニュー" });

describe("サイドバーの nav", () => {
  test.each(
    SIDEBAR_LINKS,
  )("$path を開くと、7 つのリンクが aria-label の付いた nav の中にある", async ({ path }) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* sidebarSceneAt(path);
        for (const link of SIDEBAR_LINKS) {
          s.expect(
            Locator.inside(navigation, HtmlLocator.role("link", { name: link.name })),
          ).toExist();
        }
      }),
    );
  });

  test.each(SIDEBAR_LINKS)("$path を開くと、$name のリンクだけが aria-current=page を持つ", async ({
    path,
    name,
  }) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* sidebarSceneAt(path);
        for (const link of SIDEBAR_LINKS) {
          s.expect(HtmlLocator.role("link", { name: link.name })).toHaveAttribute(
            "aria-current",
            link.name === name ? "page" : false,
          );
        }
      }),
    );
  });

  test.each(
    SIDEBAR_LINKS,
  )("$path を開くと、表示中と表示中でないリンクに当たる class が今と同じである (表示中は色に加えて太さでも示す)", async ({
    path,
    name,
  }) => {
    const applied = await runScoped(
      Effect.gen(function* () {
        const s = yield* sidebarSceneAt(path);
        return SIDEBAR_LINKS.map((link) =>
          appliedClasses(s.get(HtmlLocator.role("link", { name: link.name }))),
        );
      }),
    );
    expect(applied).toEqual(
      SIDEBAR_LINKS.map((link) =>
        [...(link.name === name ? CURRENT_LINK_CLASSES : BASE_LINK_CLASSES)].sort(),
      ),
    );
  });

  test("link の href は、それぞれの画面の route の URL である", async () => {
    const hrefs = await runScoped(
      Effect.gen(function* () {
        const s = yield* sidebarSceneAt("/account");
        return SIDEBAR_LINKS.map(
          (link) => s.get(HtmlLocator.role("link", { name: link.name })).attrs?.["href"],
        );
      }),
    );
    expect(hrefs).toEqual(SIDEBAR_LINKS.map(({ path }) => path));
  });
});

describe("セキュリティの画面の再認証", () => {
  const leftAfterRefusing = (
    request: string,
    operate: (play: OperatedPlay) => Effect.Effect<void, unknown>,
  ) => {
    const api = securityApi();
    api.answerWith(request, () => refused(403, "ReauthenticationRequired"));
    return runAccountAppAt(
      "/account/security",
      ({ play, issued }) =>
        Effect.gen(function* () {
          yield* arrived;
          yield* operate(play);
          yield* untilIssued(issued, "LeaveToReauthentication");
          return issuedTagsOf(issued).filter((tag) => tag.startsWith("LeaveTo"));
        }),
      { pages: ACCOUNT_PAGES, spaHttpClient: api.layer },
    );
  };

  test("MFA の登録が再認証を求めると、今の URL を戻り先にして再認証の入口へ移る", async () => {
    expect(await leftAfterRefusing(ENROLL, openScanStep)).toEqual(["LeaveToReauthentication"]);
  });

  test("パスキーの登録が再認証を求めると、今の URL を戻り先にして再認証の入口へ移る", async () => {
    installPasskeyBrowser(() => Promise.resolve({}));
    expect(
      await leftAfterRefusing(REGISTRATION_OPTIONS_PATH, (play) =>
        play.click(REGISTER_PASSKEY),
      ).finally(uninstallPasskeyBrowser),
    ).toEqual(["LeaveToReauthentication"]);
  });
});
