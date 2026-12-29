import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { sampleRequestOf } from "../../src/__tests__/consumer-contract-samples";
import { setEnv } from "../../src/__tests__/live-runner";
import { buildTestApp } from "../../src/__tests__/test-app";
import { join } from "node:path";
import {
  createTestingClient,
  DEV_HOME_PATH,
  TESTING_PATH,
} from "@taimei-code/auth-client-non-production";
import { SessionAnswer } from "@taimei-code/auth-client/consumer-api";
import { Schema } from "effect";
import { deleteCompaniesByNames, deleteUsersByIds } from "../../db/testing/cleanup";
import { DEV_ACCOUNTS } from "../../db/testing/dev-accounts";
import { readUserIdsByEmails } from "../../db/testing/read";
import { getTrustedOrigins } from "../../src/env";
import { consumerApiOverHttp } from "../consumer-api-over-http";
import { DEV_HOME_SIGN_IN_PATH } from "../dev-home";
import { REDIRECT_HOSTS_NOT_SWAPPED_IN_SERVER } from "../non-production-redirect-hosts-check";
import { nonProductionRoutes } from "../non-production-routes";
import { recordingEmail } from "../sent-links";
import { fakeFlagship } from "../feature-flags";
import { OUTSIDE_PRODUCTION_ONLY_MESSAGE } from "../serve-only-outside-production";
import { AUTH_HOST_ORIGIN } from "./origins";
import { devHomePropsOf, PAGE_PROPS_NOT_IN_PAGE } from "./page-props-of";
import { jsonPost } from "../../src/__tests__/scenario";
import { unusedPort } from "./unused-port";

const TESTING_ENTRY = join(import.meta.dir, "../server.ts");
const REDIRECT_HOSTS_PLUGIN = join(import.meta.dir, "../redirect-hosts-plugin.ts");
const testingServerCommand = [
  process.execPath,
  `--preload=${REDIRECT_HOSTS_PLUGIN}`,
  TESTING_ENTRY,
];

type EnvOverrides = Readonly<Record<string, string | undefined>>;

const testingServerEnv = (port: number, overrides: EnvOverrides = {}) =>
  Object.fromEntries(
    Object.entries({
      ...process.env,
      APP_ENV: "test",
      PORT: String(port),
      AUTH_TRUSTED_PROXY_HOPS: "1",
      ...overrides,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

const startServer = async (overrides: EnvOverrides = {}) => {
  const port = unusedPort();
  const child = Bun.spawn(testingServerCommand, {
    cwd: tmpdir(),
    env: testingServerEnv(port, overrides),
    stdout: "ignore",
    stderr: "pipe",
  });
  const baseUrl = `http://localhost:${port}`;
  while (!(await fetch(`${baseUrl}/health`).catch(() => null))?.ok) {
    if (child.exitCode !== null) throw new Error(await new Response(child.stderr).text());
    await Bun.sleep(100);
  }
  const stop = () => {
    child.kill();
    return child.exited;
  };
  return { baseUrl, stop };
};

const SIGN_IN_QUERY = `?${new URLSearchParams({ service_name: "accounts", redirect_url: "http://localhost:3100/account" })}`;
const devEmails = DEV_ACCOUNTS.users.map((devUser) => devUser.email);
const [owner] = DEV_ACCOUNTS.users;
if (!owner) throw new Error("DEV_ACCOUNTS has no owner");
const RETURN_TO = `${getTrustedOrigins()[0]}/`;

const sessionTokenCookieWithoutCookieCache = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0] ?? "")
    .filter((cookie) => cookie.includes("session_token="))
    .join("; ");

const sessionSeenBy = async (baseUrl: string, cookie: string) =>
  (await fetch(`${baseUrl}/api/auth/get-session`, { headers: { cookie } })).json();

const openUrlAt = (baseUrl: string, url: string, headers?: HeadersInit) => {
  const { pathname, search } = new URL(url);
  return fetch(`${baseUrl}${pathname}${search}`, { headers, redirect: "manual" });
};

describe("試験用の entry は、起動してはいけない時、理由だけを出して 0 以外で終わる", () => {
  test.each([
    ["APP_ENV が未設定", testingServerCommand, { APP_ENV: undefined }],
    ["APP_ENV=production", testingServerCommand, { APP_ENV: "production" }],
    ["APP_ENV が誤記", testingServerCommand, { APP_ENV: "prodution" }],
  ])(
    "%s なら、boot の前に本番以外の APP_ENV を求める (worker の入口と同じ文言)",
    (_, command, env) => {
      const result = Bun.spawnSync(command, {
        cwd: tmpdir(),
        env: testingServerEnv(unusedPort(), env),
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr.toString()).toBe(`${OUTSIDE_PRODUCTION_ONLY_MESSAGE}\n`);
      expect(result.stdout.toString()).toBe("");
    },
  );

  test.each([
    [
      "DATABASE_URL が local の DB でない",
      testingServerCommand,
      { DATABASE_URL: "postgres://postgres@db.example.com:5432/auth" },
      'DB の host "db.example.com" は local の DB',
    ],
    [
      "redirect 先の差し替えの preload が無い",
      [process.execPath, TESTING_ENTRY],
      {},
      REDIRECT_HOSTS_NOT_SWAPPED_IN_SERVER,
    ],
  ])("%s なら、本番以外の表を書く前に理由を出して終わる", (_, command, env, reason) => {
    const result = Bun.spawnSync(command, {
      cwd: tmpdir(),
      env: testingServerEnv(unusedPort(), env),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain(reason);
  });
});

describe("起動した試験用の entry", () => {
  const CONSUMER_COMPANY_NAME = "consumer-api-over-http";
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    await deleteUsersByIds(DEV_ACCOUNTS.users.map((devUser) => devUser.id));
    await deleteCompaniesByNames(DEV_ACCOUNTS.companies.map((devCompany) => devCompany.name));
    server = await startServer();
  }, 15_000);
  afterAll(() => server.stop());

  test("試験の利用者の loginUrl でログインでき、consumer の API がその利用者を返し、開発者ホームは開発用アカウントを出す", async () => {
    const { baseUrl } = server;
    const signedIn = await createTestingClient(baseUrl).createSignedInUser({
      companies: [{ name: CONSUMER_COMPANY_NAME, role: "OWNER" }],
      returnTo: RETURN_TO,
    });
    try {
      expect(signedIn.loginUrl).toStartWith(
        `${process.env.AUTH_SERVICE_URL}/api/auth/magic-link/verify?token=`,
      );
      const login = await openUrlAt(baseUrl, signedIn.loginUrl, {
        "x-forwarded-for": "203.0.113.5",
      });
      const cookie = sessionTokenCookieWithoutCookieCache(login);
      const consumerRequest = sampleRequestOf("session", baseUrl);
      consumerRequest.headers.set("cookie", cookie);
      const consumer = await fetch(consumerRequest);
      const answer = Schema.decodeUnknownSync(SessionAnswer)(await consumer.json());

      expect(await sessionSeenBy(baseUrl, cookie)).toMatchObject({
        session: { ipAddress: "203.0.113.5" },
      });
      expect([consumer.status, answer.user.id]).toEqual([200, signedIn.userId]);
      expect<string | undefined>(answer.currentCompany?.companyId).toBe(signedIn.companyIds[0]);
      const devHome = await fetch(`${baseUrl}${DEV_HOME_PATH}`);
      expect(devHome.status).toBe(200);
      expect(devHomePropsOf(await devHome.text()).devAccounts.map(({ email }) => email)).toEqual(
        devEmails,
      );
    } finally {
      await deleteUsersByIds([signedIn.userId]);
      await deleteCompaniesByNames([CONSUMER_COMPANY_NAME]);
    }
  });

  test.each([
    ["taimei-auth 自身の e2e だけが使うログイン URL の試験 API", `${TESTING_PATH}/login-links`],
    ["taimei-auth 自身の e2e だけが使う送ったメールの試験 API", `${TESTING_PATH}/sent-links`],
    [
      "以前の共通ログイン画面の一覧が送っていた選ぶ POST",
      `${TESTING_PATH}/account-picker${SIGN_IN_QUERY}`,
    ],
    ["試験 API のフィーチャーフラグの切り替え", `${TESTING_PATH}/feature-flags`],
    ["試験 API のフィーチャーフラグを既定に戻す口", `${TESTING_PATH}/feature-flags/reset`],
  ])("%s への POST は 404", async (_, path) => {
    const body = { email: owner.email, returnTo: RETURN_TO, userId: owner.id };
    const response = await fetch(`${server.baseUrl}${path}`, {
      ...jsonPost(body, { origin: AUTH_HOST_ORIGIN }),
      redirect: "manual",
    });

    expect(response.status).toBe(404);
  });

  test("共通ログイン画面の URL は、本番以外の画面を返さない", async () => {
    const body = await (await fetch(`${server.baseUrl}/auth/${SIGN_IN_QUERY}`)).text();

    expect(() => devHomePropsOf(body)).toThrow(PAGE_PROPS_NOT_IN_PAGE);
  });

  test("開発者ホームは「フィーチャーフラグ」の link を出さず、flag の評価の診断の GET は載せていない path と同じ status を返す", async () => {
    const statusOf = async (path: string) =>
      (await fetch(`${server.baseUrl}${TESTING_PATH}${path}`)).status;
    const home = await (await fetch(`${server.baseUrl}${DEV_HOME_PATH}`)).text();

    expect(devHomePropsOf(home).featureFlagsHref).toBeNull();
    expect(await statusOf("/feature-flags/qa-example")).toBe(await statusOf("/no-such-route"));
  });

  test("開発者ホームで選んだアカウントの session は、APP_ENV=development で起動し直しても TTL store に残り、開発用アカウントは重複しない", async () => {
    const picked = await fetch(`${server.baseUrl}${DEV_HOME_SIGN_IN_PATH}${SIGN_IN_QUERY}`, {
      method: "POST",
      headers: { origin: AUTH_HOST_ORIGIN },
      body: new URLSearchParams({ userId: owner.id }),
      redirect: "manual",
    });
    const opened = await openUrlAt(server.baseUrl, picked.headers.get("location") ?? "");
    const cookie = sessionTokenCookieWithoutCookieCache(opened);

    await server.stop();
    server = await startServer({ APP_ENV: "development" });

    expect(cookie).toContain("session_token=");
    expect(await sessionSeenBy(server.baseUrl, cookie)).toMatchObject({ user: { id: owner.id } });
    expect(await readUserIdsByEmails(devEmails)).toHaveLength(DEV_ACCOUNTS.users.length);
  }, 30_000);
});

describe("本番の worker と同じ app", () => {
  const postPaths = [
    ...new Set(
      nonProductionRoutes({
        e2eLoginLinks: true,
        consumerApiOverHttp: consumerApiOverHttp(),
        recordsEmailTo: recordingEmail.recordsEmailTo,
        featureFlags: fakeFlagship(),
      })
        .flatMap((routes) => routes.routes)
        .filter((route) => route.method === "POST")
        .map((route) => route.path),
    ),
  ];

  test.each([undefined, "production", "prodution", "test"])(
    "APP_ENV が %p でも、本番以外の route の POST が無い",
    async (value) => {
      using _env = setEnv({ APP_ENV: value });
      const app = buildTestApp();

      const statuses = await Promise.all(
        postPaths.map(async (path) => (await app.request(path, jsonPost({}))).status),
      );

      expect(postPaths.length).toBeGreaterThan(3);
      expect(statuses).toEqual(postPaths.map(() => 404));
    },
  );
});
