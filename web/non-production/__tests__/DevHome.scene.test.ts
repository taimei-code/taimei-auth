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

const NO_BROWSER_ACCOUNT_MESSAGE =
  "ログインした状態でこの browser の開発者ホームを開くと、その利用者がここに出ます。";
const BANNER = "本番以外の環境の画面です。本番の auth ホストにはありません。";
const LOCAL_EXPLORER = "http://localhost:3100/cdn-cgi/local/explorer/flagship/FLAGS";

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
const group = (name: string) => HtmlLocator.role("group", { name });
const DEV_GROUP = group("開発用アカウント");
const BROWSER_GROUP = group("この browser でログインした利用者");
const signOutForm = Locator.and(
  Locator.tag("form"),
  Locator.attr("action", "/dev-home/sign-out?q=1"),
  Locator.attr("method", "post"),
);

const makeScene = (props: ReturnType<typeof devHome>) => HtmlScene.make(DevHome, props);
type DevHomeScene = Effect.Success<ReturnType<typeof makeScene>>;

const drawn = (overrides: Partial<DevHomeProps>, check: (s: DevHomeScene) => void) =>
  runScoped(makeScene(devHome(overrides)).pipe(Effect.map(check)));

type Located = ReturnType<typeof button>;

const DRAWN: ReadonlyArray<
  readonly [string, Partial<DevHomeProps>, readonly Located[], readonly Located[]]
> = [
  [
    "ログインしていなければ、そのことを出し、ログアウトのボタンと通知を出さない",
    {},
    [inSection(Locator.text("ログインしていません"))],
    [button("ログアウト"), HtmlLocator.role("status")],
  ],
  [
    "通知が無ければ、ログイン中でも通知を出さない",
    { viewer: signedInAs(OWNER) },
    [],
    [HtmlLocator.role("status")],
  ],
  [
    "この browser の利用者がいなければ、ログインした状態で開くと出ることを書く",
    {},
    [inForm(Locator.text(NO_BROWSER_ACCOUNT_MESSAGE))],
    [],
  ],
  [
    "一覧は「開発用アカウント」と「この browser でログインした利用者」の group に分ける",
    { browserAccounts: [BROWSER_USER] },
    [inForm(DEV_GROUP), inForm(BROWSER_GROUP), inForm(button("browser-user@example.com"))],
    [],
  ],
  [
    "redirect_url を受けた時は、その URL を出し、「アカウント管理画面を開く」を出さない",
    { destination: { _tag: "Application", redirectUrl: "http://app.example/x" } },
    [Locator.text("http://app.example/x"), link("アプリケーションに戻る")],
    [link("アカウント管理画面を開く")],
  ],
  [
    "redirect_url を受けない時は、「アプリケーションに戻る」を出さない",
    {},
    [link("アカウント管理画面を開く")],
    [link("アプリケーションに戻る")],
  ],
  ["フラグの画面の link を渡されなければ描かない", {}, [], [link("フィーチャーフラグ")]],
  [
    "候補が 8 人以下なら、絞り込み欄を出さない",
    { browserAccounts: browserAccountsOf(6) },
    [],
    [accountFilter],
  ],
  [
    "候補が 1 人もいなければ、一致が無いという文言を出さない",
    { devAccounts: [] },
    [],
    [inList(Locator.text("「」に一致する利用者はいません。"))],
  ],
];

describe("開発者ホームは、ログイン中の利用者と、選んでログインできる利用者の一覧を描く", () => {
  test.each(DRAWN)("%s", (_, overrides, shown, absent) =>
    drawn(overrides, (s) => {
      shown.forEach((locator) => s.expect(locator).toExist());
      absent.forEach((locator) => s.expect(locator).toBeAbsent());
    }),
  );

  test("ログイン中は、名前、メール、事業所と role を出し、現在の事業所に印を付ける", () =>
    drawn({ viewer: signedInAs(OWNER) }, (s) => {
      for (const text of ["開発用 OWNER", "dev-owner@example.com", "OWNER", "MEMBER"]) {
        s.expect(inSection(Locator.text(text))).toExist();
      }
      s.expect(inSection(Locator.text("現在の事業所"))).toHaveCount(1);
      expect(s.all(inSection(Locator.tag("dt"))).map(Locator.textOf)).toEqual([
        "事業所 1現在の事業所",
        "事業所 2",
      ]);
    }));

  test("利用者のボタンの名前はメールで、ログイン中の利用者の行は押せず「ログイン中」と出し、userId としてその id を送る", () =>
    drawn({ viewer: signedInAs(OWNER) }, (s) => {
      const admin = inForm(button("dev-admin@example.com"));
      s.expect(inForm(button("dev-owner@example.comログイン中")))
        .toBeDisabled()
        .expect(admin)
        .toHaveAttributes(ENABLED)
        .expect(admin)
        .toHaveAttribute("name", "userId")
        .expect(admin)
        .toHaveAttribute("value", "dev-admin")
        .expect(accountsForm)
        .toHaveAttribute("action", "/dev-home/sign-in?q=1")
        .expect(accountsForm)
        .toHaveAttribute("method", "post");
    }));

  test("ログアウトの form は一覧の form の外にあり、sign-out の action に送る", () =>
    drawn({ viewer: signedInAs(OWNER) }, (s) => {
      s.expect(signOutForm)
        .toExist()
        .expect(inForm(button("ログアウト")))
        .toBeAbsent();
    }));

  test.each([
    [
      "アプリケーションに戻る",
      "http://app.example/x",
      { destination: { _tag: "Application", redirectUrl: "http://app.example/x" } },
    ],
    ["アカウント管理画面を開く", "/account", {}],
    ["フィーチャーフラグ", LOCAL_EXPLORER, { featureFlagsHref: LOCAL_EXPLORER }],
  ] as const)("「%s」の link は %s を指す", (name, href, overrides) =>
    drawn(overrides, (s) => {
      s.expect(link(name)).toHaveAttribute("href", href);
    }),
  );

  test.each([
    [signedInAs(OWNER, "JustSignedIn"), "開発用 OWNER でログインしました"],
    [{ _tag: "SignedOut", notice: "JustSignedOut" } as const, "ログアウトしました"],
  ])("選んだ直後とログアウトした直後は、status の要素でそのことを出す (%#)", (viewer, notice) =>
    drawn({ viewer }, (s) => {
      s.expect(HtmlLocator.role("status")).toHaveText(notice);
    }),
  );

  test("候補が 8 人を超えたら絞り込み欄を出し、入れた文字に前後の空白を除いて一致しない利用者を隠し、一致が無ければそう出す", () =>
    drawn({ browserAccounts: browserAccountsOf(7) }, (s) => {
      s.expect(accountFilter)
        .toExist()
        .type(accountFilter, " DEV-OWNER ")
        .expect(accountFilter)
        .toHaveValue(" DEV-OWNER ")
        .expect(inList(button("dev-owner@example.com")))
        .toExist()
        .expect(inList(button("dev-admin@example.com")))
        .toBeAbsent()
        .expect(inList(button("browser-0@example.com")))
        .toBeAbsent()
        .expect(inList(Locator.text("「 DEV-OWNER 」に一致する利用者はいません。")))
        .toBeAbsent()
        .type(accountFilter, "no-such-user")
        .expect(inList(Locator.text("「no-such-user」に一致する利用者はいません。")))
        .toExist()
        .expect(inList(DEV_GROUP))
        .toBeAbsent()
        .expect(inList(BROWSER_GROUP))
        .toBeAbsent();
    }));
});

describe("本番以外の画面の上端の帯", () => {
  test("header に、本番以外の環境の画面で、本番の auth ホストには無いことを出す", () =>
    drawn({}, (s) => {
      s.expect(HtmlLocator.role("banner")).toHaveText(BANNER);
    }));

  test("page props を読めなかった時は、読み直しを促す文言を出す", () =>
    runScoped(
      makeScene(Option.none()).pipe(
        Effect.map((s) => {
          s.expect(HtmlLocator.role("alert")).toHaveText(
            "開発者ホームの情報を読めませんでした。ページを再読み込みしてください。",
          );
        }),
      ),
    ));
});
