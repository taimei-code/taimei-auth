import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Deferred, Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import {
  CurrentCompanyMessage,
  init as initCurrentCompany,
  LoadCompanyState,
  LoadCompanyStateOutcome,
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
  ENROLL,
  openScanStep,
  REGISTER_PASSKEY,
  REGISTRATION_OPTIONS_PATH,
  securityApi,
} from "../../account/__tests__/security-play";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import {
  installPasskeyBrowser,
  uninstallPasskeyBrowser,
} from "../../shared/__tests__/passkey-browser";
import { LeaveAfterAccountDeleted } from "../document-navigation";
import {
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
      "/account/companies",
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

describe("退会した後の遷移", () => {
  test.each([
    {
      label: "プロフィールで退会した",
      path: "/account",
      deleting: [deletionButton, HtmlLocator.role("button", { name: "退会を確定する" })],
    },
  ])("$label 後は、その画面のままでも別の画面へ移った後でも、application が退会の後のログイン画面へ document を置き換える", async ({
    path,
    deleting,
  }) => {
    for (const shownPath of [path, ANOTHER_PAGE_PATH]) {
      const answered = Promise.withResolvers<Response>();
      const left = await whileBetterAuthAnswers(SIGNED_IN, () =>
        runAccountAppAt(
          path,
          ({ play, router, issued }) =>
            Effect.gen(function* () {
              for (const button of deleting) {
                yield* play.click(button);
              }
              yield* router.navigate(shownPath);
              yield* play.expect(logoutButton).toExist();
              const before = countOf(issued, "LeaveAfterAccountDeleted");
              answered.resolve(Response.json({ ok: true }));
              yield* untilIssued(issued, "LeaveAfterAccountDeleted");
              yield* play.expect(logoutButton).toExist();
              return [before, countOf(issued, "LeaveAfterAccountDeleted")];
            }),
          { pages: ACCOUNT_PAGES, deleteAccountAnswer: () => answered.promise },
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
