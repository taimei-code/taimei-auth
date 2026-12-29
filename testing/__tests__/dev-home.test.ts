import { beforeAll, describe, expect, test } from "bun:test";
import { AuthApiLive } from "../../src/auth-wiring";
import { buildTestApp } from "../../src/__tests__/test-app";
import { DEV_HOME_PATH } from "@taimei-code/auth-client-non-production";
import { Effect } from "effect";
import { addBrowserAccount, DEV_ACCOUNTS } from "../../db/testing/dev-accounts";
import { requireLocalDatabase } from "../../db/testing/local-database";
import { prepareNonProductionTables } from "../../db/testing/non-production-tables";
import { dbSuite } from "../../src/__tests__/scenario";
import {
  browserCookieHeaders,
  issuedSessionCookieCount,
  sessionUserIdOf,
  setCookieValue,
} from "../../src/__tests__/session-helpers";
import { seedUser } from "../../src/__tests__/test-db";
import { enableMfaFor } from "../../src/mfa/__tests__/helpers";
import { BROWSER_KEY_COOKIE } from "../browser-key";
import { DEV_HOME_SIGN_IN_PATH, DEV_HOME_SIGN_OUT_PATH, devHomeRoutes } from "../dev-home";
import { inBrowser, requestInBrowser, seedBrowserAccount, withCookies } from "./in-browser";
import { recordingEmail } from "../sent-links";
import { magicLinksSentWhile } from "./magic-links-sent";
import { devHomePropsOf } from "./page-props-of";
import { AUTH_HOST_ORIGIN, HEADERS_WITHOUT_AUTH_HOST_ORIGIN } from "./origins";

const REDIRECT_URL = "http://localhost:3100/account?tab=a&x=1";
const REDIRECT_QUERY = `?${new URLSearchParams({ service_name: "accounts", redirect_url: REDIRECT_URL })}`;
const QUERIES = [
  ["redirect_url を受けない", "", { _tag: "AccountPage" }],
  ["redirect_url を受けた", REDIRECT_QUERY, { _tag: "Application", redirectUrl: REDIRECT_URL }],
] as const;

const P = "dev-home-test-";
const { it } = dbSuite(P);

const app = buildTestApp((honoApp) => honoApp.route("/", devHomeRoutes(recordingEmail)));

const TEST_BROWSER_KEY = crypto.randomUUID();

const request = requestInBrowser(app, TEST_BROWSER_KEY);

const seedChoosableUser = (suffix: string, options?: { name?: string; email?: string }) =>
  seedBrowserAccount(TEST_BROWSER_KEY, suffix, options);

const [owner, admin] = DEV_ACCOUNTS.users;
if (!owner || !admin) throw new Error("DEV_ACCOUNTS has fewer than 2 users");

const propsOf = async (response: Response) => devHomePropsOf(await response.text());

const openHome = async (headers?: HeadersInit, query = "") =>
  propsOf(await request(`${DEV_HOME_PATH}${query}`, { headers }));

const emailsOf = (accounts: readonly { readonly email: string }[]) =>
  accounts.map(({ email }) => email);

const signedInAccountOf = ({ viewer }: Awaited<ReturnType<typeof openHome>>) =>
  viewer._tag === "SignedIn" ? viewer.account : undefined;

const withAuthHostOrigin = (headers?: HeadersInit) => {
  const headersWithOrigin = new Headers(headers);
  headersWithOrigin.set("origin", AUTH_HOST_ORIGIN);
  return headersWithOrigin;
};

const choose = (userId: string, headers?: HeadersInit, query = "") =>
  request(`${DEV_HOME_SIGN_IN_PATH}${query}`, {
    method: "POST",
    headers: withAuthHostOrigin(headers),
    body: new URLSearchParams({ userId }),
  });

const signOut = (headers: HeadersInit, query = "") =>
  request(`${DEV_HOME_SIGN_OUT_PATH}${query}`, {
    method: "POST",
    headers: withAuthHostOrigin(headers),
  });

const locationOf = (response: Response) =>
  new URL(response.headers.get("location") ?? "", "http://localhost");

const openMagicLink = (chosen: Response, headers?: HeadersInit) => {
  const magicLink = locationOf(chosen);
  return request(`${magicLink.pathname}${magicLink.search}`, { headers });
};

const signInAs = async (userId: string, headers?: HeadersInit) =>
  browserCookieHeaders(await openMagicLink(await choose(userId, headers), headers));

const signedInUserIdOf = (headers: Headers) =>
  Effect.runPromise(Effect.provide(sessionUserIdOf(headers), AuthApiLive));

const setCookieOf = (response: Response, name: string) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));

const expectNoticeCookie = (response: Response, name: string, value: string) => {
  const cookie = setCookieOf(response, name) ?? "";
  expect(setCookieValue(cookie)).toBe(value);
  for (const attribute of ["Path=/dev-home", "HttpOnly", "SameSite=Lax", "Max-Age=300"]) {
    expect(cookie).toContain(attribute);
  }
};

beforeAll(() => prepareNonProductionTables(requireLocalDatabase(process.env.DATABASE_URL)));

describe("開発者ホームは、ログイン中の利用者と、選んでログインできる利用者の一覧を出す", () => {
  test("ログインしていなければ、そのことと、開発用アカウントを決めた順に渡し、戻り先をアカウント管理画面にする", async () => {
    const props = await openHome();

    expect(props.viewer._tag).toBe("SignedOut");
    expect(emailsOf(props.devAccounts)).toEqual(DEV_ACCOUNTS.users.map(({ email }) => email));
    expect(props.destination).toEqual({ _tag: "AccountPage" });
  });

  it("利用者の名前に HTML があっても、page の script 要素を閉じずに、そのままの名前を渡す", function* () {
    const name = "</script><script>x</script>";
    const user = yield* seedChoosableUser("escape", { name });

    const body = yield* Effect.promise(async () =>
      (await request(DEV_HOME_PATH, { headers: await signInAs(user.id) })).text(),
    );

    expect(body).not.toContain("<script>x");
    expect(signedInAccountOf(devHomePropsOf(body))?.name).toBe(name);
  });

  test("ログイン中の利用者は、ACTIVE の事業所と role を渡し、現在の事業所に印を付ける", async () => {
    const companies = signedInAccountOf(await openHome(await signInAs(owner.id)))?.companies ?? [];

    expect(companies.length).toBeGreaterThan(0);
    expect(companies.filter(({ isCurrent }) => isCurrent)).toHaveLength(1);
  });
});

describe("開発者ホームは、開発用アカウントと、この browser でログインした利用者だけを候補に出す", () => {
  test.each([
    ["無い", undefined],
    ["空", ""],
    ["server の発行した形でない", "planted-key"],
  ])(
    "browser の鍵の cookie が %s なら、全 path に届く HttpOnly の新しい鍵を置く",
    async (_, value) => {
      const headers =
        value === undefined ? {} : withCookies(undefined, { [BROWSER_KEY_COOKIE]: value });

      const response = await app.request(DEV_HOME_PATH, { headers });

      const cookie = setCookieOf(response, BROWSER_KEY_COOKIE) ?? "";
      expect(setCookieValue(cookie)).not.toBe("");
      expect(setCookieValue(cookie)).not.toBe(value);
      expect(cookie).toContain("Path=/;");
      expect(cookie).toContain("HttpOnly");
    },
  );

  test("browser の鍵の cookie があれば、置き直さない", async () => {
    expect(setCookieOf(await request(DEV_HOME_PATH), BROWSER_KEY_COOKIE)).toBeUndefined();
  });

  it("ほかの browser でログインした利用者は、一覧に出さず、選んでも 404 で、Magic Link を送らない", function* () {
    const user = yield* seedUser("other-browser");
    yield* Effect.promise(() => addBrowserAccount(`${P}other-browser`, user.id));

    const props = yield* Effect.promise(() => openHome());
    const { response, magicLinksSent } = yield* magicLinksSentWhile(() => choose(user.id));

    expect(emailsOf([...props.devAccounts, ...props.browserAccounts])).not.toContain(user.email);
    expect(response.status).toBe(404);
    expect(magicLinksSent).toBe(0);
  });

  it("ログイン中に開発者ホームを開くと、その利用者をその browser の候補に足し、選べるようにする", function* () {
    const user = yield* seedChoosableUser("recorded");
    const signedIn = yield* Effect.promise(() => signInAs(user.id));
    const newBrowserKey = crypto.randomUUID();
    const newBrowser = (headers?: HeadersInit) => inBrowser(newBrowserKey, headers);

    const props = yield* Effect.promise(() => openHome(newBrowser(signedIn)));
    const chosen = yield* Effect.promise(() => choose(user.id, newBrowser()));

    expect(emailsOf(props.browserAccounts)).toContain(user.email);
    expect(chosen.status).toBe(303);
  });

  it("記録しない宛先の利用者は、ログイン中に開発者ホームを開いても候補に足さず、選んでも 404 で、Magic Link を送らない (選べると本物のメールを送り、記録から link を取り出せない)", function* () {
    const user = yield* seedChoosableUser("unrecorded");
    const signedIn = yield* Effect.promise(() => signInAs(user.id));
    const appRecordingNoOne = buildTestApp((honoApp) =>
      honoApp.route("/", devHomeRoutes({ recordsEmailTo: () => false })),
    );
    const requestInNewBrowser = requestInBrowser(appRecordingNoOne, crypto.randomUUID());

    const props = yield* Effect.promise(async () =>
      propsOf(await requestInNewBrowser(DEV_HOME_PATH, { headers: signedIn })),
    );
    const { response, magicLinksSent } = yield* magicLinksSentWhile(() =>
      requestInNewBrowser(DEV_HOME_SIGN_IN_PATH, {
        method: "POST",
        headers: withAuthHostOrigin(),
        body: new URLSearchParams({ userId: user.id }),
      }),
    );

    expect(emailsOf(props.browserAccounts)).not.toContain(user.email);
    expect(response.status).toBe(404);
    expect(magicLinksSent).toBe(0);
  });
});

describe("開発者ホームで利用者を選ぶと、Magic Link でその利用者にログインし、開発者ホームに戻る", () => {
  test.each(QUERIES)(
    "%s 時は、同じ query の開発者ホームへ戻り、ログインしたことと戻り先を出す",
    async (_, query, destination) => {
      const home = await propsOf(await request(`${DEV_HOME_PATH}${query}`));
      const { response: chosen, magicLinksSent } = await Effect.runPromise(
        magicLinksSentWhile(() => choose(owner.id, undefined, query)),
      );

      expect(home.signInAction).toBe(`${DEV_HOME_SIGN_IN_PATH}${query}`);
      expect(home.signOutAction).toBe(`${DEV_HOME_SIGN_OUT_PATH}${query}`);
      expect([chosen.status, magicLinksSent]).toEqual([303, 1]);
      expectNoticeCookie(chosen, "dev_home_chosen_user", owner.id);
      expect(locationOf(chosen).pathname).toBe("/api/auth/magic-link/verify");
      expect(locationOf(chosen).searchParams.get("callbackURL")).toBe(`${DEV_HOME_PATH}${query}`);

      const opened = await openMagicLink(chosen);
      const returned = locationOf(opened);
      expect([opened.status, returned.pathname]).toEqual([302, DEV_HOME_PATH]);
      expect(returned.searchParams.get("redirect_url")).toBe(query === "" ? null : REDIRECT_URL);
      const signedIn = browserCookieHeaders(opened);
      expect(await signedInUserIdOf(signedIn)).toBe(owner.id);
      const props = await openHome(
        withCookies(signedIn, { dev_home_chosen_user: owner.id }),
        returned.search,
      );
      expect(signedInAccountOf(props)?.email).toBe(owner.email);
      expect(props.viewer.notice).toBe("JustSignedIn");
      expect(props.destination).toEqual(destination);
    },
  );

  test("ログイン中に別の利用者を選ぶと、その利用者の session に切り替わる", async () => {
    const asOwner = await signInAs(owner.id);

    const asAdmin = await signInAs(admin.id, asOwner);

    expect(await signedInUserIdOf(asAdmin)).toBe(admin.id);
    expect(signedInAccountOf(await openHome(asAdmin))?.email).toBe(admin.email);
  });

  it.each(QUERIES)(
    "MFA を有効にした利用者を選ぶと、%s時も session を作らず MFA チャレンジへ移す",
    function* ([, query]) {
      const user = yield* seedChoosableUser("mfa");
      yield* enableMfaFor(user);

      const opened = yield* Effect.promise(async () =>
        openMagicLink(await choose(user.id, undefined, query)),
      );

      expect([opened.status, locationOf(opened).pathname]).toEqual([302, "/auth/mfa"]);
      expect(yield* issuedSessionCookieCount(opened.headers)).toBe(0);
    },
  );

  test("同じ利用者を同じ query で 2 回同時に選んでも、どちらも Magic Link へ 303 で移し、どちらの link でもその利用者にログインできる", async () => {
    const chosen = await Promise.all([
      choose(owner.id, undefined, REDIRECT_QUERY),
      choose(owner.id, undefined, REDIRECT_QUERY),
    ]);

    expect(chosen.map(({ status }) => status)).toEqual([303, 303]);
    const opened = await Promise.all(chosen.map((response) => openMagicLink(response)));
    expect(
      await Promise.all(opened.map((response) => signedInUserIdOf(browserCookieHeaders(response)))),
    ).toEqual([owner.id, owner.id]);
  });

  test("いない利用者を選ぶと 404、利用者を送らないと 400", async () => {
    const empty = await request(DEV_HOME_SIGN_IN_PATH, {
      method: "POST",
      headers: withAuthHostOrigin(),
      body: new URLSearchParams(),
    });

    expect([(await choose("no-such-user")).status, empty.status]).toEqual([404, 400]);
  });

  it("Magic Link を作れずに選ぶのが失敗すると、選んだ利用者の cookie を置かない", function* () {
    const user = yield* seedChoosableUser("no-link", { email: `${P}not-an-email` });

    const chosen = yield* Effect.promise(() => choose(user.id));

    expect(chosen.status).toBeGreaterThanOrEqual(400);
    expect(setCookieOf(chosen, "dev_home_chosen_user")).toBeUndefined();
  });
});

describe("開発者ホームでログアウトすると、session を消して開発者ホームに戻る", () => {
  test.each(QUERIES)(
    "%s 時は、同じ query の開発者ホームへ 303 で移し、session と cookie を消して、ログアウトしたことを出す",
    async (_, query) => {
      const signedIn = await signInAs(owner.id);

      const signedOut = await signOut(signedIn, query);

      expect(signedOut.status).toBe(303);
      expect(signedOut.headers.get("location")).toBe(`${DEV_HOME_PATH}${query}`);
      expect(await signedInUserIdOf(signedIn)).toBeUndefined();
      expect(
        signedOut.headers.getSetCookie().some((cookie) => cookie.includes("session_token=;")),
      ).toBe(true);
      expectNoticeCookie(signedOut, "dev_home_signed_out", "1");
      const props = await openHome(browserCookieHeaders(signedOut));
      expect(props.viewer).toEqual({ _tag: "SignedOut", notice: "JustSignedOut" });
    },
  );
});

describe("開発者ホームは service_name と redirect_url の組が許可されない時、何もしない", () => {
  test.each([
    [
      "許可されない host の redirect_url",
      { service_name: "accounts", redirect_url: "https://evil.example/" },
    ],
    ["service_name だけ", { service_name: "accounts" }],
    ["redirect_url だけ", { redirect_url: REDIRECT_URL }],
  ])(
    "%s なら、開くとエラー画面へ移し、選ぶのもログアウトも 400 で session は残る",
    async (_, params) => {
      const query = `?${new URLSearchParams(params)}`;
      const signedIn = await signInAs(owner.id);

      const opened = await request(`${DEV_HOME_PATH}${query}`);
      const chosen = await choose(owner.id, undefined, query);
      const signedOut = await signOut(signedIn, query);

      expect([opened.status, opened.headers.get("location")]).toEqual([
        302,
        "/auth/error?reason=invalid_redirect_url",
      ]);
      expect([chosen.status, signedOut.status]).toEqual([400, 400]);
      expect(await signedInUserIdOf(signedIn)).toBe(owner.id);
    },
  );
});

describe("開発者ホームの POST は、auth ホスト以外の Origin から送られると 403 を返し、何もしない", () => {
  test.each([
    ...HEADERS_WITHOUT_AUTH_HOST_ORIGIN,
    ["別の origin の JSON", { origin: "https://evil.example", "content-type": "application/json" }],
  ])(
    "%s から送ると、選ぶのもログアウトも 403 で、Magic Link を送らず、session は残る",
    async (_, headers) => {
      const signedIn = await signInAs(owner.id);

      const { response: chosen, magicLinksSent } = await Effect.runPromise(
        magicLinksSentWhile(() =>
          request(DEV_HOME_SIGN_IN_PATH, {
            method: "POST",
            headers: { ...headers },
            body: new URLSearchParams({ userId: owner.id }),
          }),
        ),
      );
      const signedOut = await request(DEV_HOME_SIGN_OUT_PATH, {
        method: "POST",
        headers: { ...headers, cookie: signedIn.get("cookie") ?? "" },
      });

      expect([chosen.status, signedOut.status, magicLinksSent]).toEqual([403, 403, 0]);
      expect(await chosen.text()).toBe('{"_tag":"Forbidden"}');
      expect(await signedInUserIdOf(signedIn)).toBe(owner.id);
    },
  );
});

describe("開発者ホームは、利用者を選んだ直後とログアウトした直後を、一度きりの cookie で次の画面に伝える", () => {
  const chosenOwner: Record<string, string> = { dev_home_chosen_user: owner.id };
  const signedOutMark: Record<string, string> = { dev_home_signed_out: "1" };

  test.each([
    ["選んだ利用者がログイン中", owner.id, chosenOwner, "JustSignedIn"],
    ["選んだ利用者と違う利用者がログイン中", admin.id, chosenOwner, "None"],
    ["ログアウトした印があり未ログイン", undefined, signedOutMark, "JustSignedOut"],
    ["ログアウトした印があるがログイン中", owner.id, signedOutMark, "None"],
    ["通知の cookie が無く未ログイン", undefined, {}, "None"],
    ["通知の cookie が無くログイン中", owner.id, {}, "None"],
  ] as const)(
    "%s なら、通知は決まった値で、通知の cookie を両方消す",
    async (_, userId, cookies, notice) => {
      const session = userId === undefined ? undefined : await signInAs(userId);

      const response = await request(DEV_HOME_PATH, { headers: withCookies(session, cookies) });

      for (const name of ["dev_home_chosen_user", "dev_home_signed_out"]) {
        const cookie = setCookieOf(response, name) ?? "";
        expect(setCookieValue(cookie)).toBe("");
        expect(cookie).toContain("Max-Age=0");
        expect(cookie).toContain("Path=/dev-home");
      }
      expect((await propsOf(response)).viewer.notice).toBe(notice);
    },
  );
});
