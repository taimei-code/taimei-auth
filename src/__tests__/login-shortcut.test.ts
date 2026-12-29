import { describe, expect, test } from "bun:test";
import { Layer } from "effect";
import { Hono } from "hono";
import type { UserRepo } from "../repositories";
import type { AuthApi } from "../auth-service";
import { SESSION_COOKIE_HEADER } from "../handlers/__tests__/helpers";
import { runProgramInRoute } from "../handlers/__tests__/run-program-in-route";
import { loginShortcut, loginShortcutProgram } from "../handlers/login-shortcut";
import {
  authFailing,
  authLayer,
  sessionOf,
  signedIn,
  userRepoFailing,
  userRepoLayer,
} from "../membership/__tests__/test-layers";
import { recordSentry } from "./sentry-recorder";

const ORIGIN = "http://auth.taimei-code.com";
const ACCOUNT_URL = `${ORIGIN}/account`;
const LOGIN_URL = `${ORIGIN}/auth/?service_name=accounts&redirect_url=http%3A%2F%2Fauth.taimei-code.com%2Faccount`;

const app = new Hono().route("/", loginShortcut);

const runProgram = (path: string, auth: Layer.Layer<AuthApi | UserRepo>, cookie = true) =>
  runProgramInRoute(
    path,
    `${ORIGIN}${path}`,
    loginShortcutProgram,
    auth,
    cookie ? { headers: SESSION_COOKIE_HEADER } : undefined,
  );

const redirection = (response: Response) => [
  response.status,
  response.headers.get("location"),
  response.headers.get("cache-control"),
  response.headers.get("vary"),
];
const toLogin = (location = LOGIN_URL) => [302, location, "private, no-store", "Cookie"];

const down = new Error("store down");

describe("loginShortcut", () => {
  const { exceptions: captured } = recordSentry();
  test.each([
    ["/login", LOGIN_URL],
    ["/", LOGIN_URL],
    ["/login?error=signin_failed", `${LOGIN_URL}&error=signin_failed`],
    ["/?error=signin_failed", `${LOGIN_URL}&error=signin_failed`],
    ["/login?evil=injection&service_name=overridden", LOGIN_URL],
  ])(
    "cookie の無い GET %s は、cache を禁じてログインの画面へ移し、error だけを引き継ぐ",
    async (path, location) => {
      expect(redirection(await app.request(`${ORIGIN}${path}`))).toEqual(toLogin(location));
    },
  );

  test.each(["/login", "/"])(
    "session のある GET %s は、cache を禁じて /account へ移す",
    async (path) => {
      expect(redirection(await runProgram(path, signedIn()))).toEqual(toLogin(ACCOUNT_URL));
    },
  );

  test("cookie が無ければ AuthApi に触れない", async () => {
    const auth = Layer.mergeAll(authFailing(down), userRepoLayer([]));

    expect(redirection(await runProgram("/login", auth, false))).toEqual(toLogin());
    expect(captured).toEqual([]);
  });

  test.each([
    [
      "user 行の無い session",
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoLayer([]),
      ),
      [],
    ],
    ["AuthApi の失敗", Layer.mergeAll(authFailing(down), userRepoLayer([])), [down]],
    [
      "user 行の読み出しの失敗",
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoFailing(down),
      ),
      [down],
    ],
  ])("%sはログインの画面へ移し、失敗だけを Sentry に warning で残す", async (_, auth, failures) => {
    expect(redirection(await runProgram("/login", auth))).toEqual(toLogin());
    expect(captured).toMatchObject(
      failures.map((cause) => [cause, { level: "warning", tags: { handler: "loginShortcut" } }]),
    );
  });
});
