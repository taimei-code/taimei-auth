import { buildAuthLoginUrl, buildCompanySignupUrl } from "@taimei-code/auth-client";
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlHead } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";

import { NOTHING_RELEASED } from "@core/feature-flag-contract";

import { ENABLED } from "../../shared/__tests__/enabled";
import { canaryIconId } from "../../auth/canary-tokens";
import { OtherPageLink, SignInOrSignUpPage } from "../../auth/pages/SignInOrSignUp";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  answeringFetchWith,
  answeringSpaHttpClient,
  fetchStub,
  spaHttpClientOver,
} from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { routeHref } from "../../shared/route-href";
import { AuthAppNoDeps } from "../auth/main";
import { AuthRoute } from "../auth/route";
import { ReplaceDocument } from "../document-navigation";
import { keyedByProps } from "../keyed-by-props";
import { AUTH_APP_ORIGIN, authAppPropsAt, authRouteAt, playAuthAppAt } from "./auth-app-play";
import {
  arrivedWithin,
  decodeMagicLinkRequest,
  MAGIC_LINK_SENT,
  withPasskeySupport,
} from "./sign-in-fakes";

const SEARCH = new URLSearchParams({
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/",
}).toString();

const REAUTHENTICATION_RETURN = encodeURIComponent("https://auth.taimei-code.com/account");

const INVALID_REDIRECT_ALERT = "不正なリダイレクト URL";

const SESSION = { session: { id: "session-1" }, user: { id: "user-1" } };

const COMPANY = {
  company_id: "company-a",
  company_name: "事業所A",
  company_org_code: "CORPORATE",
  role: "OWNER",
  id: "membership-a",
  joined_at: "2026-01-01T00:00:00.000Z",
};

const membershipsResponseOf = (memberships: ReadonlyArray<typeof COMPANY>) =>
  Response.json({ current_company_id: null, memberships });

const gatedMemberships = () => {
  const requests: string[] = [];
  const answered: string[] = [];
  const opened: Array<() => void> = [];
  return {
    requests,
    answered,
    layer: spaHttpClientOver(
      fetchStub(async (input) => {
        requests.push(new URL(input instanceof Request ? input.url : input).pathname);
        await new Promise<void>((resolve) => {
          opened.push(resolve);
        });
        answered.push(new URL(input instanceof Request ? input.url : input).pathname);
        return membershipsResponseOf([COMPANY]);
      }),
    ),
    release: (index: number) => opened[index]?.(),
  };
};

const companyUrl = (redirectUrl: string) =>
  `/auth/signup/company?${new URLSearchParams({ service_name: "taimei", redirect_url: redirectUrl })}`;

describe("route ごとの document の title", () => {
  test.each([
    { pageName: "ログイン", href: `/auth?${SEARCH}` },
    { pageName: "新規登録", href: `/auth/signup?${SEARCH}` },
    { pageName: "事業所の登録", href: `/auth/signup/company?${SEARCH}` },
    {
      pageName: "もう一度ログイン",
      href: `/auth/reauthenticate?redirect_url=${REAUTHENTICATION_RETURN}`,
    },
    { pageName: "招待の受諾", href: "/auth/signup/accept-invitation?invitation_token=tok" },
    { pageName: "多要素認証 (MFA)", href: "/auth/mfa" },
    { pageName: "エラー", href: "/auth/error?reason=signin_failed" },
    { pageName: "エラー", href: "/auth/no-such-page" },
  ])("$href を開くと、title は「$pageName | taimei-auth」になる", async ({ pageName, href }) => {
    const title = await runOnTestHost(
      playAuthAppAt(href, ({ play }) => Effect.succeed(play.root.head<HtmlHead.HtmlHead>().title)),
    );
    expect(title).toBe(`${pageName} | taimei-auth`);
  });

  test("route が変わると、title も新しい route の名前に替わる", async () => {
    const titles = await runOnTestHost(
      playAuthAppAt("/auth/error", ({ play, router }) =>
        Effect.gen(function* () {
          const before = play.root.head<HtmlHead.HtmlHead>().title;
          yield* router.navigate("/auth/mfa");
          yield* play.expect(HtmlLocator.role("heading", { name: "多要素認証 (MFA)" })).toExist();
          return [before, play.root.head<HtmlHead.HtmlHead>().title];
        }),
      ),
    );
    expect(titles).toEqual(["エラー | taimei-auth", "多要素認証 (MFA) | taimei-auth"]);
  });
});

describe("sign-in の parameter が不正な時のエラー画面への移動", () => {
  test("RejectedSignInParams の route を開くと、履歴を積まずにエラー画面 (reason=invalid_redirect_url) へ移る", async () => {
    const opened = await runOnTestHost(
      playAuthAppAt("/auth", ({ play, history }) =>
        Effect.gen(function* () {
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          return { entries: history.entries(), loaded: history.loaded() };
        }),
      ),
    );
    expect(opened).toEqual({
      entries: ["/auth/error?reason=invalid_redirect_url"],
      loaded: [],
    });
  });

  test("エラー画面の alert は不正なリダイレクト URL を伝える", async () => {
    await runOnTestHost(
      playAuthAppAt("/auth", ({ play }) =>
        play.expect(HtmlLocator.role("alert")).toHaveText(new RegExp(INVALID_REDIRECT_ALERT)),
      ),
    );
  });

  test("別の route から RejectedSignInParams へ移っても、移った分の 1 件を置き換えるだけで履歴を増やさない", async () => {
    const entries = await runOnTestHost(
      playAuthAppAt("/auth/mfa", ({ play, history, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("/auth");
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText(new RegExp(INVALID_REDIRECT_ALERT));
          return history.entries();
        }),
      ),
    );
    expect(entries).toEqual(["/auth/mfa", "/auth/error?reason=invalid_redirect_url"]);
  });
});

describe("事業所の登録の画面への入り方と出方", () => {
  test("/auth/signup/company を開くと session を確かめに行く", async () => {
    const requested: string[] = [];
    const spaHttpClient = answeringSpaHttpClient((url) => {
      requested.push(url.pathname);
      return membershipsResponseOf([]);
    });
    const requests = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company?${SEARCH}`,
        ({ play }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.label("事業所名")).toExist();
            return [...requested];
          }),
        { spaHttpClient, session: SESSION },
      ),
    );
    expect(requests).toEqual(["/api/account/memberships"]);
  });

  test.each([
    ["許可された redirect_url", "https://app.taimei-code.com/", `?${SEARCH}`],
    [
      "許可されない redirect_url",
      "/account",
      `?service_name=taimei&redirect_url=${encodeURIComponent("https://evil.example.com/")}`,
    ],
    ["search の無い URL", "/account", ""],
  ])("%s で開くと、戻り先は %s になる", async (_, redirectUrl, search) => {
    const spaHttpClient = answeringSpaHttpClient(() => membershipsResponseOf([COMPANY]));
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company${search}`,
        ({ documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([{ _tag: "ReplaceDocument", href: redirectUrl }]);
  });

  test("session が無ければ、今の URL を戻り先にしてログイン画面へ移る", async () => {
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company?${SEARCH}`,
        ({ documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { session: null },
      ),
    );
    expect(documentLeft).toEqual([{ _tag: "LeaveToSignIn" }]);
  });

  test("所属があれば、戻り先へ document を置き換える", async () => {
    const spaHttpClient = answeringSpaHttpClient(() => membershipsResponseOf([COMPANY]));
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company?${SEARCH}`,
        ({ documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([
      { _tag: "ReplaceDocument", href: "https://app.taimei-code.com/" },
    ]);
  });

  test("ログアウトの後は、末尾に / の無いログイン画面を読み直す", async () => {
    const spaHttpClient = answeringSpaHttpClient(() => membershipsResponseOf([]));
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company?${SEARCH}`,
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* play.click(HtmlLocator.role("button", { name: "別のアカウントでログインする" }));
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([
      {
        _tag: "LoadDocument",
        href: `/auth?service_name=accounts&redirect_url=${encodeURIComponent(`${AUTH_APP_ORIGIN}/account`)}`,
      },
    ]);
  });

  test("別の画面へ移った後に届いた古い応答は、捨てる", async () => {
    const memberships = gatedMemberships();
    const opened = await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company?${SEARCH}`,
        ({ play, router, documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => memberships.requests.length === 1);
            yield* router.navigate("/auth/error");
            yield* play.expect(HtmlLocator.role("alert")).toExist();
            memberships.release(0);
            yield* arrivedWithin(() => memberships.answered.length === 1);
            yield* TestHost.settle;
            return [...documentLeft];
          }),
        { spaHttpClient: memberships.layer, session: SESSION },
      ),
    );
    expect(opened).toEqual([]);
  });

  test("同じ画面で redirect_url だけが変わった後に届いた古い応答は、捨てる", async () => {
    const memberships = gatedMemberships();
    const first = "https://app.taimei-code.com/a";
    const second = "https://app.taimei-code.com/b";
    const seen = await runOnTestHost(
      playAuthAppAt(
        companyUrl(first),
        ({ router, documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => memberships.requests.length === 1);
            yield* router.navigate(companyUrl(second));
            yield* arrivedWithin(() => memberships.requests.length === 2);
            memberships.release(0);
            yield* arrivedWithin(() => memberships.answered.length === 1);
            yield* TestHost.settle;
            const afterLateResponse = [...documentLeft];
            memberships.release(1);
            yield* arrivedWithin(() => documentLeft.length > 0);
            return { afterLateResponse, afterCurrentResponse: [...documentLeft] };
          }),
        { spaHttpClient: memberships.layer, session: SESSION },
      ),
    );
    expect(seen).toEqual({
      afterLateResponse: [],
      afterCurrentResponse: [{ _tag: "ReplaceDocument", href: second }],
    });
  });
});

describe("事業所の登録の画面を開くと確認の間の status を出す", () => {
  const checkingBeforeForm = (play: Parameters<Parameters<typeof playAuthAppAt>[1]>[0]["play"]) =>
    Effect.gen(function* () {
      yield* play.expect(HtmlLocator.role("status")).toExist();
      yield* play.expect(HtmlLocator.label("事業所名")).toBeAbsent();
      yield* play.expect(HtmlLocator.role("button", { name: "事業所を作成" })).toBeAbsent();
    });

  test.each([
    [
      "許可されない redirect_url",
      `?${new URLSearchParams({ service_name: "taimei", redirect_url: "https://evil.example.com/" })}`,
    ],
    ["search の無い URL", ""],
  ])("%s で開いても、エラー画面でなく確認の間の status を出す", async (_, search) => {
    const memberships = gatedMemberships();
    await runOnTestHost(
      playAuthAppAt(
        `/auth/signup/company${search}`,
        ({ play }) =>
          Effect.gen(function* () {
            yield* checkingBeforeForm(play);
            yield* play.expect(Locator.text("不正なリダイレクト URL")).toBeAbsent();
            yield* play.expect(Locator.text("エラーが発生しました")).toBeAbsent();
          }),
        { spaHttpClient: memberships.layer, session: SESSION },
      ),
    );
  });

  test("auth-client が組む事業所作成画面の URL を開くと、確認の間の status を出す", async () => {
    const url = new URL(
      buildCompanySignupUrl({
        authBaseUrl: "https://auth.taimei-code.com",
        service: "taimei",
        returnTo: "https://app.taimei-code.com/",
      }),
    );
    const memberships = gatedMemberships();
    await runOnTestHost(
      playAuthAppAt(`${url.pathname}${url.search}`, ({ play }) => checkingBeforeForm(play), {
        spaHttpClient: memberships.layer,
        session: SESSION,
      }),
    );
  });
});

const MFA_CHALLENGE_STATE_PATH = "/api/mfa/challenge";

const MFA_CHALLENGE_VERIFY_PATH = "/api/mfa/challenge/verify";

type Gate = Readonly<{ opened: Promise<void>; open: () => void }>;

const newGate = (): Gate => {
  const opening = { open: () => {} };
  const opened = new Promise<void>((resolve) => {
    opening.open = resolve;
  });
  return { opened, open: () => opening.open() };
};

const answeringChallenge = (
  config: Readonly<{ pendingBy: ReadonlyArray<boolean>; gated: boolean }>,
) => {
  const gates = new Map<number, Gate>();
  const gateOf = (index: number) => {
    const existing = gates.get(index);
    if (existing !== undefined) {
      return existing;
    }
    const created = newGate();
    gates.set(index, created);
    return created;
  };
  const stateRequests: string[] = [];
  const verifyRequests: string[] = [];
  return {
    layer: spaHttpClientOver(
      fetchStub(async (input) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        if (pathname === MFA_CHALLENGE_VERIFY_PATH) {
          verifyRequests.push(pathname);
          return Response.json({ redirect_url: "https://app.taimei-code.com/" });
        }
        const index = stateRequests.length;
        stateRequests.push(pathname);
        if (config.gated) {
          await gateOf(index).opened;
        }
        return Response.json({ pending: config.pendingBy[index] ?? true });
      }),
    ),
    stateRequests,
    verifyRequests,
    release: (index: number) => gateOf(index).open(),
  };
};

const codeInput = HtmlLocator.label("確認コード");

describe("MFA チャレンジの画面への入り方と出方", () => {
  test("/auth/mfa を開くと状態を読みに行く", async () => {
    const challenge = answeringChallenge({ pendingBy: [true], gated: false });
    const requested = await runOnTestHost(
      playAuthAppAt(
        "/auth/mfa",
        ({ play }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => challenge.stateRequests.length > 0);
            yield* arrivedWithin(() => play.root.model() !== undefined);
            yield* play.expect(codeInput).toExist();
            return [...challenge.stateRequests];
          }),
        { spaHttpClient: challenge.layer },
      ),
    );
    expect(requested).toEqual([MFA_CHALLENGE_STATE_PATH]);
  });

  test("戻り先の許可の一覧に無い host でも、ログインのやり直しの link を作って画面を出す", async () => {
    const challenge = answeringChallenge({ pendingBy: [false], gated: false });
    await runOnTestHost(
      playAuthAppAt(
        "/auth/mfa",
        ({ play }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => challenge.stateRequests.length > 0);
            yield* play
              .expect(HtmlLocator.role("link", { name: "ログイン画面へ" }))
              .toHaveAttributes({
                href: `/auth?service_name=accounts&redirect_url=${encodeURIComponent(`${AUTH_APP_ORIGIN}/account`)}`,
              });
          }),
        { spaHttpClient: challenge.layer },
      ),
    );
  });

  test("チャレンジを通ると、戻り先へ document を置き換える", async () => {
    const challenge = answeringChallenge({ pendingBy: [true], gated: false });
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        "/auth/mfa",
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => challenge.stateRequests.length > 0);
            yield* play.type(codeInput, "123456");
            yield* play.submit(codeInput);
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient: challenge.layer },
      ),
    );
    expect(documentLeft).toEqual([
      { _tag: "ReplaceDocument", href: "https://app.taimei-code.com/" },
    ]);
  });

  test("別の画面へ移った後に届いた古い応答は、捨てる", async () => {
    const challenge = answeringChallenge({ pendingBy: [false, true], gated: true });
    const seen = await runOnTestHost(
      playAuthAppAt(
        "/auth/mfa",
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => challenge.stateRequests.length === 1);
            yield* router.navigate("/auth/error");
            yield* play.expect(HtmlLocator.role("alert")).toExist();
            challenge.release(0);
            yield* play.expect(HtmlLocator.role("alert")).toExist();
            yield* router.navigate("/auth/mfa");
            yield* arrivedWithin(() => challenge.stateRequests.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            yield* play.expect(HtmlLocator.role("link", { name: "ログイン画面へ" })).toBeAbsent();
            challenge.release(1);
            yield* arrivedWithin(() => play.root.model() !== undefined);
            yield* play.expect(codeInput).toExist();
            return [...challenge.stateRequests];
          }),
        { spaHttpClient: challenge.layer },
      ),
    );
    expect(seen).toEqual([MFA_CHALLENGE_STATE_PATH, MFA_CHALLENGE_STATE_PATH]);
  });
});

const AUTH_ORIGIN = "https://auth.taimei-code.com";

const alert = HtmlLocator.role("alert");
const emailField = HtmlLocator.label("メールアドレス");
const nameField = HtmlLocator.label("お名前");
const form = HtmlLocator.role("form");
const buttonNamed = (name: string) => HtmlLocator.role("button", { name });
const linkNamed = (name: string) => HtmlLocator.role("link", { name });

describe("共通ログイン画面と共通サインアップ画面への入り方", () => {
  test.each([
    "/auth",
    "/auth/signup",
  ])("%s の search が通らなければ、不正なリダイレクト URL のエラー画面へ置き換える", async (path) => {
    const opened = await runOnTestHost(
      playAuthAppAt(
        `${path}?service_name=taimei&redirect_url=${encodeURIComponent("https://evil.example.com/")}`,
        ({ play, history }) =>
          Effect.gen(function* () {
            yield* play.expect(alert).toHaveText(new RegExp(INVALID_REDIRECT_ALERT));
            return { entries: history.entries(), loaded: history.loaded() };
          }),
      ),
    );
    expect(opened).toEqual({
      entries: ["/auth/error?reason=invalid_redirect_url"],
      loaded: [],
    });
  });

  test("再認証の入口は、accounts の戻り先でログインの手段を出し、下の link を戻り先に向ける", async () => {
    const returnTo = `${AUTH_ORIGIN}/account/security`;
    await runOnTestHost(
      playAuthAppAt(
        `/auth/reauthenticate?redirect_url=${encodeURIComponent(returnTo)}`,
        ({ play }) =>
          Effect.gen(function* () {
            yield* play.expect(Locator.text("taimei-auth にもう一度ログイン")).toExist();
            yield* play.expect(buttonNamed("Magic Link を送信")).toExist();
            yield* play.expect(buttonNamed("GitHub でログイン")).toExist();
            yield* play
              .expect(linkNamed("元の画面へ戻る"))
              .toHaveAttributes({ href: returnTo, rel: "external" });
          }),
      ),
    );
  });

  test.each([
    "",
    `?redirect_url=${encodeURIComponent("https://app.taimei-code.com/")}`,
  ])("再認証の入口の戻り先 '%s' が auth ホストでなければ、不正なリダイレクト URL のエラー画面へ置き換える", async (search) => {
    const entries = await runOnTestHost(
      playAuthAppAt(`/auth/reauthenticate${search}`, ({ play, history }) =>
        Effect.gen(function* () {
          yield* play.expect(alert).toHaveText(new RegExp(INVALID_REDIRECT_ALERT));
          return history.entries();
        }),
      ),
    );
    expect(entries).toEqual(["/auth/error?reason=invalid_redirect_url"]);
  });

  test("ログイン画面の新規登録への link は、宣言した search だけを持つ", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth/?${SEARCH}&error=signin_failed`, ({ play }) =>
        play.expect(linkNamed("新規登録")).toHaveAttribute("href", `/auth/signup?${SEARCH}`),
      ),
    );
  });

  test("ログイン画面から新規登録画面へ移ると、入力を引き継がずに画面を作り直す", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* play.type(emailField, "user@example.com");
          yield* play.expect(emailField).toHaveValue("user@example.com");
          yield* router.navigate(`/auth/signup?${SEARCH}`);
          yield* play.expect(Locator.text("taimei に登録")).toExist();
          yield* play.expect(emailField).toHaveValue("");
          yield* play.expect(nameField).toHaveValue("");
          yield* play.expect(linkNamed("ログイン")).toHaveAttribute("href", `/auth?${SEARCH}`);
        }),
      ),
    );
  });

  test("ログイン画面からほかの画面へ移ると、canary の favicon を外す", async () => {
    const iconLinksOf = (play: { readonly root: { head: <H>() => H } }) =>
      play.root.head<HtmlHead.HtmlHead>().links;
    const reauthenticateUrl = `/auth/reauthenticate?redirect_url=${encodeURIComponent(`${AUTH_ORIGIN}/account`)}`;
    const seen = await runOnTestHost(
      playAuthAppAt(
        `/auth?${SEARCH}`,
        ({ play, router }) =>
          Effect.gen(function* () {
            const onSignIn = iconLinksOf(play);
            yield* router.navigate(`/auth/signup?${SEARCH}`);
            yield* play.expect(Locator.text("taimei に登録")).toExist();
            const onSignUp = iconLinksOf(play);
            yield* router.navigate(reauthenticateUrl);
            yield* play.expect(Locator.text("taimei-auth にもう一度ログイン")).toExist();
            const onReauthenticate = iconLinksOf(play);
            yield* router.navigate("/auth/error");
            yield* play.expect(alert).toExist();
            return { onSignIn, onSignUp, onReauthenticate, onError: iconLinksOf(play) };
          }),
        { canaryTokenId: "token-1" },
      ),
    );
    const icon = HtmlHead.link({
      rel: "icon",
      href: "/auth/canary-token/token-1.ico",
      type: "image/x-icon",
      key: canaryIconId,
    });
    expect(seen).toEqual({
      onSignIn: [icon],
      onSignUp: [icon],
      onReauthenticate: [icon],
      onError: [],
    });
  });

  test("canary の token が無ければ、ログイン画面は favicon を足さない", async () => {
    const links = await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}`, ({ play }) =>
        Effect.succeed(play.root.head<HtmlHead.HtmlHead>().links),
      ),
    );
    expect(links).toEqual([]);
  });

  test("古い画面の送信の結果は、作り直した画面を変えない", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let answered = 0;
    await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* answeringFetchWith(async () => {
            await gate;
            answered += 1;
            return Response.json(MAGIC_LINK_SENT);
          });
          yield* play.type(emailField, "user@example.com");
          yield* play.submit(form);
          yield* router.navigate(`/auth/signup?${SEARCH}`);
          yield* play.expect(Locator.text("taimei に登録")).toExist();
          release();
          yield* arrivedWithin(() => answered === 1);
          yield* play.expect(Locator.text("Magic Link を送信しました")).toBeAbsent();
          yield* play.expect(emailField).toHaveAttributes(ENABLED);
          yield* play.expect(emailField).toHaveValue("");
        }),
      ),
    );
  });
});

describe("打たれた URL の保ち方", () => {
  const pathAndSearchOf = (url: string) => {
    const { pathname, search } = new URL(url);
    return `${pathname}${search}`;
  };

  const unknownKeySearch = `${SEARCH}&utm_source=newsletter`;

  test.each([
    [
      "auth-client が組む共通ログイン画面の URL",
      pathAndSearchOf(
        buildAuthLoginUrl({
          authBaseUrl: AUTH_APP_ORIGIN,
          service: "taimei",
          returnTo: "https://app.taimei-code.com/",
        }),
      ),
    ],
    ["末尾の / の無い共通ログイン画面の URL", `/auth?${SEARCH}`],
    ["未知の search の key を持つ共通ログイン画面の URL", `/auth/?${unknownKeySearch}`],
    ["未知の search の key を持つ共通サインアップ画面の URL", `/auth/signup?${unknownKeySearch}`],
  ])("%s を開いても、URL を書き換えない", async (_name, url) => {
    const entries = await runOnTestHost(
      playAuthAppAt(url, ({ play, history }) =>
        Effect.gen(function* () {
          yield* play.expect(form).toExist();
          return history.entries();
        }),
      ),
    );
    expect(entries).toEqual([url]);
  });
});

describe("redirect で読む route の URL の保ち方", () => {
  test.each([
    ["戻り先の無い事業所の登録の URL", "/auth/signup/company?utm_source=newsletter"],
    [
      "未知の search の key を持つ再認証の URL",
      `/auth/reauthenticate?redirect_url=${REAUTHENTICATION_RETURN}&utm_source=newsletter`,
    ],
    ["定義外の理由を持つエラー画面の URL", "/auth/error?reason=bogus"],
    [
      "未知の search の key を持つ招待の受諾の URL",
      "/auth/signup/accept-invitation?invitation_token=e2e-invitation-token&utm_source=newsletter",
    ],
    ["末尾の / を持つ新規登録の URL", `/auth/signup/?${SEARCH}`],
  ])("%s を開いても、URL を書き換えない", async (_name, url) => {
    const entries = await runOnTestHost(
      playAuthAppAt(url, ({ history }) => Effect.sync(() => history.entries())),
    );
    expect(entries).toEqual([url]);
  });
});

describe("application の中の link", () => {
  test("同じ application の画面への link は document を読み直さない", async () => {
    const left = await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}`, ({ play, history, router }) =>
        Effect.gen(function* () {
          const signUpHref = `/auth/signup?${SEARCH}`;
          yield* play
            .expect(linkNamed("新規登録"))
            .toHaveAttributes({ href: signUpHref, rel: false });
          yield* router.navigate(signUpHref);
          yield* play.expect(Locator.text("taimei に登録")).toExist();
          return { entries: history.entries(), loaded: history.loaded() };
        }),
      ),
    );
    expect(left).toEqual({ entries: [`/auth?${SEARCH}`, `/auth/signup?${SEARCH}`], loaded: [] });
  });

  test("別の application の画面への link は document を読み直す", async () => {
    const returnTo = `${AUTH_ORIGIN}/account`;
    const loaded = await runOnTestHost(
      playAuthAppAt(
        `/auth/reauthenticate?redirect_url=${encodeURIComponent(returnTo)}`,
        ({ play, history, router }) =>
          Effect.gen(function* () {
            yield* play
              .expect(linkNamed("元の画面へ戻る"))
              .toHaveAttributes({ href: returnTo, rel: "external" });
            yield* router.navigate(returnTo);
            return history.loaded();
          }),
      ),
    );
    expect(loaded).toEqual([returnTo]);
  });
});

describe("共通ログイン画面と共通サインアップ画面を開くと出る文言", () => {
  const DISALLOWED_SEARCH = new URLSearchParams({
    service_name: "taimei",
    redirect_url: "https://evil.example.com/",
  }).toString();

  test.each([
    "/auth",
    "/auth/",
  ])("%s のログイン画面は見出し、説明、入力欄、2 つのボタン、URL の注意を出す", async (path) => {
    await runOnTestHost(
      playAuthAppAt(`${path}?${SEARCH}`, ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(Locator.text("taimei にログイン")).toExist();
          yield* play
            .expect(Locator.text("Magic Link または GitHub アカウントでログイン"))
            .toExist();
          yield* play.expect(emailField).toExist();
          yield* play.expect(buttonNamed("Magic Link を送信")).toExist();
          yield* play.expect(buttonNamed("GitHub でログイン")).toExist();
          yield* play
            .expect(Locator.text("URL が auth.taimei-code.com であることを確認してください"))
            .toExist();
        }),
      ),
    );
  });

  test("新規登録画面は見出し、説明、お名前とメールアドレスの入力欄、2 つのボタンを出す", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth/signup?${SEARCH}`, ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(Locator.text("taimei に登録")).toExist();
          yield* play.expect(Locator.text("Magic Link または GitHub で新規登録")).toExist();
          yield* play.expect(nameField).toExist();
          yield* play.expect(emailField).toExist();
          yield* play.expect(buttonNamed("Magic Link で登録")).toExist();
          yield* play.expect(buttonNamed("GitHub で登録")).toExist();
        }),
      ),
    );
  });

  test("ログイン画面と新規登録画面の間の link は、宣言した search だけを引き継ぐ", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}&error=signin_failed`, ({ play }) =>
        play.expect(linkNamed("新規登録")).toHaveAttribute("href", `/auth/signup?${SEARCH}`),
      ),
    );
    await runOnTestHost(
      playAuthAppAt(`/auth/signup?${SEARCH}&error=signin_failed`, ({ play }) =>
        play.expect(linkNamed("ログイン")).toHaveAttribute("href", `/auth?${SEARCH}`),
      ),
    );
  });

  test.each([
    ["/auth", "Magic Link を送信"],
    ["/auth/signup", "Magic Link で登録"],
  ])("許可されない redirect_url の %s は入力欄と送信のボタンを出さない (許可された URL では出す)", async (path, submitName) => {
    await runOnTestHost(
      playAuthAppAt(`${path}?${SEARCH}`, ({ play }) =>
        play.expect(buttonNamed(submitName)).toExist(),
      ),
    );
    await runOnTestHost(
      playAuthAppAt(`${path}?${DISALLOWED_SEARCH}`, ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(alert).toExist();
          yield* play.expect(buttonNamed(submitName)).toBeAbsent();
          yield* play.expect(emailField).toBeAbsent();
        }),
      ),
    );
  });
});

describe("共通ログイン画面のパスキーでのログインの出方", () => {
  test("パスキーでログインすると、server の返した遷移先へ document を置き換える", async () => {
    const left = await runScoped(
      Effect.gen(function* () {
        const route = authRouteAt(`/auth?${SEARCH}`);
        if (!AuthRoute.guards.SignIn(route)) {
          return yield* Effect.die(new Error("ログイン画面の route でない"));
        }
        const s = yield* HtmlScene.make(AuthAppNoDeps, authAppPropsAt(route));
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
        const { key } = keyedByProps({
          kind: "SignIn",
          purpose: {
            type: "Ordinary",
            target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
          },
          origin: AUTH_APP_ORIGIN,
          canaryTokenId: undefined,
          otherPageLink: OtherPageLink.InApp({
            href: routeHref(AuthRoute.SignUp, { search: route.search }),
          }),
        });
        s.childEmit(SignInOrSignUpPage, key, {
          _tag: "SignedInWithPasskey",
          redirectUrl: "https://app.taimei-code.com/next",
        });
        s.expectExact(ReplaceDocument);
        const issued = s.pending.map(({ command }) => command.args);
        s.resolve(ReplaceDocument, Component.noop);
        return issued;
      }),
    );
    expect(left).toEqual([{ href: "https://app.taimei-code.com/next" }]);
  });
});

describe("招待の token を持つ入口と持たない入口", () => {
  const TARGET_URL = "https://app.taimei-code.com/dashboard?tab=1&x=2#top";
  const INVITATION_SEARCH = new URLSearchParams({
    service_name: "taimei",
    redirect_url: TARGET_URL,
    invitation_token: "token-1",
  }).toString();
  const ACCEPT_URL = `${AUTH_ORIGIN}/auth/signup/accept-invitation?${new URLSearchParams({
    invitation_token: "token-1",
    service_name: "taimei",
    redirect_url: TARGET_URL,
  })}`;
  const LOCAL_ACCEPT_URL = ACCEPT_URL.replace(AUTH_ORIGIN, AUTH_APP_ORIGIN);

  const sentCallbackUrl = (path: string) => {
    const bodies: Array<string> = [];
    return runOnTestHost(
      playAuthAppAt(path, ({ play }) =>
        Effect.gen(function* () {
          yield* answeringFetchWith(async ({ body }) => {
            bodies.push(body);
            return Response.json(MAGIC_LINK_SENT);
          });
          if (path.startsWith("/auth/signup")) {
            yield* play.type(nameField, "山田 太郎");
          }
          yield* play.type(emailField, "user@example.com");
          yield* play.submit(form);
          yield* arrivedWithin(() => bodies.length === 1);
          yield* play.expect(Locator.text("Magic Link を送信しました")).toExist();
          return decodeMagicLinkRequest(bodies[0]).callbackURL;
        }),
      ),
    );
  };

  test.each([
    "/auth",
    "/auth/signup",
  ])("%s を招待の token つきで開いてメールアドレスを送ると、Magic Link の callback は受諾画面の URL で token と戻り先の組を持つ", async (path) => {
    expect(await sentCallbackUrl(`${path}?${INVITATION_SEARCH}`)).toBe(LOCAL_ACCEPT_URL);
  });

  test("招待の token が無い /auth の Magic Link の callback は redirect_url のまま", async () => {
    expect(
      await sentCallbackUrl(
        `/auth?${new URLSearchParams({ service_name: "taimei", redirect_url: TARGET_URL })}`,
      ),
    ).toBe(TARGET_URL);
  });

  test("戻り先が許可の外なら、招待の token があっても不正なリダイレクト URL のエラー画面へ置き換える", async () => {
    const entries = await runOnTestHost(
      playAuthAppAt(
        `/auth?${new URLSearchParams({
          service_name: "taimei",
          redirect_url: "https://evil.example.com/",
          invitation_token: "token-1",
        })}`,
        ({ play, history }) =>
          Effect.gen(function* () {
            yield* play.expect(alert).toHaveText(new RegExp(INVALID_REDIRECT_ALERT));
            return history.entries();
          }),
      ),
    );
    expect(entries).toEqual(["/auth/error?reason=invalid_redirect_url"]);
  });

  test("招待の token を持つログイン画面は、GitHub のボタンを出さず、パスキーの入口を問い合わせない", async () => {
    await runOnTestHost(
      withPasskeySupport(
        playAuthAppAt(`/auth?${INVITATION_SEARCH}`, ({ play }) =>
          Effect.gen(function* () {
            yield* play.expect(buttonNamed("Magic Link を送信")).toExist();
            yield* play.expect(buttonNamed("GitHub でログイン")).toBeAbsent();
            yield* play.expect(buttonNamed("パスキーでログイン")).toBeAbsent();
          }),
        ),
      ),
    );
  });

  test("招待の token を持たないログイン画面は、GitHub のボタンを出し、パスキーの入口を問い合わせる", async () => {
    await runOnTestHost(
      withPasskeySupport(
        playAuthAppAt(`/auth?${SEARCH}`, ({ play }) =>
          Effect.gen(function* () {
            yield* play.expect(buttonNamed("GitHub でログイン")).toExist();
            yield* play.expect(buttonNamed("パスキーでログイン")).toExist();
          }),
        ),
      ),
    );
  });

  test("招待の token と sign_up_url を持つログイン画面と新規登録画面の間の link は、両方を引き継ぐ", async () => {
    const carried = new URLSearchParams({
      service_name: "taimei",
      redirect_url: TARGET_URL,
      sign_up_url: "https://app.taimei-code.com/welcome",
      invitation_token: "token-1",
    });
    await runOnTestHost(
      playAuthAppAt(`/auth?${carried}`, ({ play }) =>
        play.expect(linkNamed("新規登録")).toHaveAttribute("href", `/auth/signup?${carried}`),
      ),
    );
    await runOnTestHost(
      playAuthAppAt(`/auth/signup?${carried}`, ({ play }) =>
        play.expect(linkNamed("ログイン")).toHaveAttribute("href", `/auth?${carried}`),
      ),
    );
  });

  test("受諾画面の URL を戻り先にしたログイン画面 (invitation_token の param が無い) は、GitHub を出し、callback はその戻り先のまま", async () => {
    const search = new URLSearchParams({ service_name: "accounts", redirect_url: ACCEPT_URL });
    await runOnTestHost(
      playAuthAppAt(`/auth?${search}`, ({ play }) =>
        play.expect(buttonNamed("GitHub でログイン")).toExist(),
      ),
    );
    expect(await sentCallbackUrl(`/auth?${search}`)).toBe(ACCEPT_URL);
  });
});

describe("root は起動の時に公開中の機能を 1 回読む", () => {
  test.each([
    "/auth/mfa",
    "/auth/error",
    "/auth/no-such-page",
  ])("%s を開くと、公開中の機能を 1 回読み、読むまでは何も公開していない", async (href) => {
    const before = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(AuthAppNoDeps, authAppPropsAt(authRouteAt(href)));
        s.expectExact(LoadReleasedFeatures);
        const releasedFeatures = s.model.releasedFeatures;
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
        return releasedFeatures;
      }),
    );
    expect(before).toEqual(NOTHING_RELEASED);
  });

  test("公開中の機能を読み終えると、読んだ値を持つ", async () => {
    const after = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(AuthAppNoDeps, authAppPropsAt(authRouteAt("/auth/error")));
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
        return s.model.releasedFeatures;
      }),
    );
    expect(after).toEqual(NOTHING_RELEASED);
  });
});

describe("Back で戻った画面", () => {
  test("Magic Link の送信の途中で別の画面へ移って Back で戻ると、送信中のまま止まらず、入力を受け付ける画面を作り直す", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth?${SEARCH}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* answeringFetchWith(() => new Promise<Response>(() => {}));
          yield* play.type(emailField, "user@example.com");
          yield* play.submit(form);
          yield* play.expect(emailField).toBeDisabled(true);
          yield* router.navigate(`/auth/signup?${SEARCH}`);
          yield* play.expect(Locator.text("taimei に登録")).toExist();
          yield* router.back;
          yield* play.expect(Locator.text("taimei にログイン")).toExist();
          yield* play.expect(emailField).toHaveAttributes(ENABLED);
          yield* play.expect(emailField).toHaveValue("");
        }),
      ),
    );
  });

  test("MFA の確認コードを入れて別の画面へ移って Back で戻ると、入れたコードを画面に戻さない", async () => {
    const challenge = answeringChallenge({ pendingBy: [true, true], gated: false });
    await runOnTestHost(
      playAuthAppAt(
        "/auth/mfa",
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.type(codeInput, "123456");
            yield* router.navigate("/auth/error");
            yield* play.expect(HtmlLocator.role("alert")).toExist();
            yield* router.back;
            yield* arrivedWithin(() => challenge.stateRequests.length === 2);
            yield* play.expect(codeInput).toHaveValue("");
          }),
        { spaHttpClient: challenge.layer },
      ),
    );
  });
});
