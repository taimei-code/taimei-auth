import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../src/shared/__tests__/enabled";
import { runScoped } from "../../src/shared/__tests__/effect-ui-runners";
import { DevHome } from "../DevHome";
import type { DevHomeProps, PageAccount, Viewer } from "../page-props";

const OWNER: PageAccount = {
  id: "dev-owner",
  name: "開発用 OWNER",
  email: "dev-owner@example.com",
  companies: [
    { id: "cmp-1", name: "事業所 1", role: "OWNER", isCurrent: true },
    { id: "cmp-2", name: "事業所 2", role: "MEMBER", isCurrent: false },
  ],
};
const ADMIN: PageAccount = {
  ...OWNER,
  id: "dev-admin",
  name: "開発用 ADMIN",
  email: "dev-admin@example.com",
};
const BROWSER_USER: PageAccount = {
  ...OWNER,
  id: "browser-user",
  email: "browser-user@example.com",
};

const browserAccountsOf = (count: number): PageAccount[] =>
  Array.from({ length: count }, (_, index) => ({
    ...BROWSER_USER,
    id: `browser-${index}`,
    email: `browser-${index}@example.com`,
  }));

const SIGNED_OUT: Viewer = { _tag: "SignedOut", notice: "None" };
const signedInAs = (account: PageAccount, notice: "JustSignedIn" | "None" = "None"): Viewer => ({
  _tag: "SignedIn",
  account,
  notice,
});

const devHome = (overrides: Partial<DevHomeProps> = {}) =>
  Option.some<DevHomeProps>({
    _tag: "DevHome",
    devAccounts: [OWNER, ADMIN],
    browserAccounts: [],
    viewer: SIGNED_OUT,
    destination: { _tag: "AccountPage" },
    signInAction: "/dev-home/sign-in?q=1",
    signOutAction: "/dev-home/sign-out?q=1",
    featureFlagsHref: null,
    ...overrides,
  });

const signedInSection = HtmlLocator.role("region", { name: "ログイン中の利用者" });
const accountList = HtmlLocator.role("region", { name: "ログインする利用者を選ぶ" });
const accountsForm = Locator.and(Locator.tag("form"), Locator.attr("id", "accounts"));
const accountFilter = HtmlLocator.role("searchbox", { name: "利用者を絞り込む" });
const inSection = Locator.inside(signedInSection);
const inForm = Locator.inside(accountsForm);
const inList = Locator.inside(accountList);
const button = (name: string) => HtmlLocator.role("button", { name });
const link = (name: string) => HtmlLocator.role("link", { name });
const signOutForm = Locator.and(
  Locator.tag("form"),
  Locator.attr("action", "/dev-home/sign-out?q=1"),
  Locator.attr("method", "post"),
);

describe("開発者ホームは、ログイン中の利用者と、選んでログインできる利用者の一覧を描く", () => {
  test("ログインしていなければ、そのことを出し、ログアウトのボタンを出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(inSection(Locator.text("ログインしていません")))
          .toExist()
          .expect(button("ログアウト"))
          .toBeAbsent();
      }),
    );
  });

  test("ログイン中は、名前、メール、事業所と role を出し、現在の事業所に印を付ける", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ viewer: signedInAs(OWNER) }));
        s.expect(inSection(Locator.text("開発用 OWNER")))
          .toExist()
          .expect(inSection(Locator.text("dev-owner@example.com")))
          .toExist()
          .expect(inSection(Locator.text("事業所 1")))
          .toExist()
          .expect(inSection(Locator.text("事業所 2")))
          .toExist()
          .expect(inSection(Locator.text("OWNER")))
          .toExist()
          .expect(inSection(Locator.text("MEMBER")))
          .toExist()
          .expect(inSection(Locator.text("現在の事業所")))
          .toHaveCount(1);
        expect(s.all(inSection(Locator.tag("dt"))).map(Locator.textOf)).toEqual([
          "事業所 1現在の事業所",
          "事業所 2",
        ]);
      }),
    );
  });

  test("利用者のボタンの名前はメールで、ログイン中の利用者の行は押せず「ログイン中」と出し、userId としてその id を送る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ viewer: signedInAs(OWNER) }));
        s.expect(inForm(button("dev-owner@example.comログイン中")))
          .toBeDisabled()
          .expect(inForm(button("dev-admin@example.com")))
          .toHaveAttributes(ENABLED)
          .expect(inForm(button("dev-admin@example.com")))
          .toHaveAttribute("name", "userId")
          .expect(inForm(button("dev-admin@example.com")))
          .toHaveAttribute("value", "dev-admin")
          .expect(accountsForm)
          .toHaveAttribute("action", "/dev-home/sign-in?q=1")
          .expect(accountsForm)
          .toHaveAttribute("method", "post");
      }),
    );
  });

  test("ログアウトの form は一覧の form の外にあり、sign-out の action に送る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ viewer: signedInAs(OWNER) }));
        s.expect(signOutForm)
          .toExist()
          .expect(inForm(button("ログアウト")))
          .toBeAbsent();
      }),
    );
  });

  test("一覧は「開発用アカウント」と「この browser でログインした利用者」の fieldset と legend に分ける", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ browserAccounts: [BROWSER_USER] }));
        s.expect(inForm(HtmlLocator.role("group", { name: "開発用アカウント" })))
          .toExist()
          .expect(inForm(HtmlLocator.role("group", { name: "この browser でログインした利用者" })))
          .toExist()
          .expect(inForm(button("browser-user@example.com")))
          .toExist();
      }),
    );
  });

  test("この browser の利用者がいなければ、ログインした状態で開発者ホームを開くと出ることを書く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(
          inForm(
            Locator.text(
              "ログインした状態でこの browser の開発者ホームを開くと、その利用者がここに出ます。",
            ),
          ),
        ).toExist();
      }),
    );
  });

  test("redirect_url を受けた時は、その URL と「アプリケーションに戻る」を出し、「アカウント管理画面を開く」を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          DevHome,
          devHome({ destination: { _tag: "Application", redirectUrl: "http://app.example/x" } }),
        );
        s.expect(Locator.text("http://app.example/x"))
          .toExist()
          .expect(link("アプリケーションに戻る"))
          .toHaveAttribute("href", "http://app.example/x")
          .expect(link("アカウント管理画面を開く"))
          .toBeAbsent();
      }),
    );
  });

  test("redirect_url を受けない時は、「アカウント管理画面を開く」を出し、「アプリケーションに戻る」を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(link("アカウント管理画面を開く"))
          .toHaveAttribute("href", "/account")
          .expect(link("アプリケーションに戻る"))
          .toBeAbsent();
      }),
    );
  });

  test.each([
    [signedInAs(OWNER, "JustSignedIn"), "開発用 OWNER でログインしました"],
    [{ _tag: "SignedOut", notice: "JustSignedOut" } as const, "ログアウトしました"],
  ])("選んだ直後とログアウトした直後は、status の要素でそのことを出す (%#)", async (viewer, notice) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ viewer }));
        s.expect(HtmlLocator.role("status")).toHaveText(notice);
      }),
    );
  });

  test("通知が無ければ、status の要素を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ viewer: signedInAs(OWNER) }));
        s.expect(HtmlLocator.role("status")).toBeAbsent();
      }),
    );
  });

  test("候補が 8 人以下なら、絞り込み欄を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(accountFilter).toBeAbsent();
        const eight = yield* HtmlScene.make(
          DevHome,
          devHome({ browserAccounts: browserAccountsOf(6) }),
        );
        eight.expect(accountFilter).toBeAbsent();
      }),
    );
  });

  test("候補が 1 人もいなければ、一致が無いという文言を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ devAccounts: [] }));
        s.expect(inList(Locator.text("「」に一致する利用者はいません。"))).toBeAbsent();
      }),
    );
  });

  test("候補が 8 人を超えたら絞り込み欄を出し、入れた文字に一致しない利用者を隠し、一致が無ければそう出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          DevHome,
          devHome({ browserAccounts: browserAccountsOf(7) }),
        );
        s.expect(accountFilter)
          .toExist()
          .type(accountFilter, "DEV-OWNER")
          .expect(inList(button("dev-owner@example.com")))
          .toExist()
          .expect(inList(button("dev-admin@example.com")))
          .toBeAbsent()
          .expect(inList(button("browser-0@example.com")))
          .toBeAbsent()
          .expect(inList(Locator.text("「DEV-OWNER」に一致する利用者はいません。")))
          .toBeAbsent()
          .type(accountFilter, "no-such-user")
          .expect(inList(Locator.text("「no-such-user」に一致する利用者はいません。")))
          .toExist()
          .expect(inList(HtmlLocator.role("group", { name: "開発用アカウント" })))
          .toBeAbsent()
          .expect(inList(HtmlLocator.role("group", { name: "この browser でログインした利用者" })))
          .toBeAbsent();
      }),
    );
  });
});

describe("本番以外の画面の上端の帯", () => {
  test("header に、本番以外の環境の画面で、本番の auth ホストには無いことを出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(HtmlLocator.role("banner")).toHaveText(
          "本番以外の環境の画面です。本番の auth ホストにはありません。",
        );
      }),
    );
  });

  test("page props を読めなかった時は、読み直しを促す文言を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, Option.none());
        s.expect(HtmlLocator.role("alert")).toHaveText(
          "開発者ホームの情報を読めませんでした。ページを再読み込みしてください。",
        );
      }),
    );
  });
});

describe("開発者ホームは、フィーチャーフラグを切り替える画面の link を渡された時だけ、その link を描く", () => {
  test("link を渡されたら、「フィーチャーフラグ」の link をその href で描く", async () => {
    const href = "http://localhost:3100/cdn-cgi/local/explorer/flagship/FLAGS";
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome({ featureFlagsHref: href }));
        s.expect(link("フィーチャーフラグ")).toHaveAttribute("href", href);
      }),
    );
  });

  test("link を渡されなければ、「フィーチャーフラグ」の link を描かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DevHome, devHome());
        s.expect(link("フィーチャーフラグ")).toBeAbsent();
      }),
    );
  });
});
