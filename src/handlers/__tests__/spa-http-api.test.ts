import { describe, expect, spyOn, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Hono } from "hono";
import { partial, setEnv } from "../../__tests__/live-runner";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { membershipRepoFailing, signedIn } from "../../membership/__tests__/test-layers";
import { MembershipRepo } from "../../repositories";
import type { AppServices } from "../../runtime";
import { runtimeServices } from "../request-http-api";
import { mountSpaApi } from "../spa-http-api";
import { spaEndpointTable } from "../../spa-contract-table";
import { buildAppWith, buildAppAs, SESSION_COOKIE_HEADER } from "./helpers";
import { jsonPost } from "../../__tests__/scenario";

const { exceptions: captured } = recordSentry();
const dbCause = new Error("db timeout");
const MEMBERSHIPS = "/api/account/memberships";
const MEMBERS = "/api/account/companies/co_none/members";

const signedInApp = <A extends AppServices>(...overrides: Layer.Layer<A>[]) =>
  buildAppWith(Layer.mergeAll(signedIn("u_db", "db@example.com"), ...overrides));

const signedGet = (app: Hono, path: string, init?: RequestInit) =>
  app.request(path, { headers: SESSION_COOKIE_HEADER, ...init });

const signedPost = (app: Hono, path: string, body: unknown) =>
  app.request(path, jsonPost(body, SESSION_COOKIE_HEADER));

const invite = (email: string) =>
  signedPost(signedInApp(), "/api/account/companies/co_none/invitations", {
    email,
    role: "MEMBER",
  });

describe("Hono に載せた SPA の HttpApi", () => {
  test("defect は 500 で、Sentry に原 Error が error level で届く", async () => {
    const boom = new Error("boom");
    const app = buildAppAs(null, { getSession: () => Effect.die(boom) });
    expect((await signedGet(app, MEMBERS)).status).toBe(500);
    expect(captured.map(([e, ctx]) => [e, ctx?.level])).toEqual([[boom, "error"]]);
  });

  test("境界の失敗は 500 で、cause を warning level で、spaApi の名前と endpoint の method と path を付けて Sentry と console に残す", async () => {
    using consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = signedInApp(membershipRepoFailing(dbCause));
    expect((await signedGet(app, `${MEMBERS}?x=1`)).status).toBe(500);
    expect(captured).toEqual([
      [
        dbCause,
        {
          tags: { handler: "spaApi" },
          extra: { method: "GET", path: MEMBERS },
          level: "warning",
        },
      ],
    ]);
    expect(consoleError.mock.calls).toEqual([[`[spaApi] GET ${MEMBERS}`, dbCause]]);
  });

  test.each(["text/plain", "text/ping"])(
    "他の origin の画面が preflight 無しで送れる %s の書き込みは、どの endpoint も handler の前に 403 で拒む",
    async (contentType) => {
      const app = signedInApp();
      const writes = spaEndpointTable().filter(({ method }) => method !== "GET");
      const answers = await Promise.all(
        writes.map(async ({ name, method, path }) => {
          const response = await app.request(path, {
            method,
            headers: {
              ...SESSION_COOKIE_HEADER,
              "Content-Type": contentType,
              Origin: "https://other.taimei-code.com",
              "Sec-Fetch-Site": "same-site",
            },
            body: "PING",
          });
          return [name, response.status, await response.text()];
        }),
      );
      expect(writes).not.toBeEmpty();
      expect(answers).toEqual(writes.map(({ name }) => [name, 403, "Forbidden"]));
    },
  );

  test("入力の decode の 400、cookie の無い 401、所属の無い人の 403 は Sentry に送らない", async () => {
    const statuses = [
      (await invite("not-an-email")).status,
      (await buildAppAs(null).request(MEMBERS)).status,
      (await signedGet(signedInApp(), MEMBERS)).status,
    ];
    expect([statuses, captured]).toEqual([[400, 401, 403], []]);
  });

  test.each([
    ["a.b+c@example.co.jp", 403, '{"_tag":"Forbidden"}'],
    ["O'Neil@example.com", 403, '{"_tag":"Forbidden"}'],
    ["a@b", 400, ""],
    ["a..b@example.com", 400, ""],
    [".a@example.com", 400, ""],
    ["a@-example.com", 400, ""],
    ["ａ@example.com", 400, ""],
  ])(
    "所属の無い人の %s への招待は、decode で拒めば guard より先に 400、ほかは 403 (%i)",
    async (email, status, body) => {
      const res = await invite(email);
      expect([res.status, await res.text()]).toEqual([status, body]);
    },
  );

  test("avatar の upload token は、Vercel Blob の client が送る body (clientPayload・multipart 省略) を受けて client token を返す", async () => {
    using _env = setEnv({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_teststore_secret" });
    const res = await signedPost(signedInApp(), "/api/account/avatar/upload-token", {
      type: "blob.generate-client-token",
      payload: { pathname: "avatar.png" },
    });
    expect([res.status, await res.json<unknown>()]).toEqual<unknown>([
      200,
      {
        type: "blob.generate-client-token",
        clientToken: expect.stringMatching(/^vercel_blob_client_teststore_/),
      },
    ]);
  });

  test("Vercel からの blob.upload-completed は契約に無いので 400", async () => {
    const res = await signedPost(signedInApp(), "/api/account/avatar/upload-token", {
      type: "blob.upload-completed",
      payload: { blob: { url: "https://x/avatar.png" }, tokenPayload: null },
    });
    expect(res.status).toBe(400);
  });

  test("handler は mount の時点では組まず、最初の request で 1 回だけ組む", async () => {
    let builds = 0;
    const app = new Hono();
    mountSpaApi(
      app,
      Layer.mergeAll(
        runtimeServices(),
        signedIn(),
        Layer.effectDiscard(Effect.sync(() => builds++)),
      ),
    );
    const beforeRequest = builds;
    await signedGet(app, MEMBERSHIPS);
    const afterFirstRequest = builds;
    await signedGet(app, MEMBERSHIPS);
    expect([beforeRequest, afterFirstRequest > 0, builds - afterFirstRequest]).toEqual([
      0,
      true,
      0,
    ]);
  });

  test("途中で接続を切った request は Sentry に送らない", async () => {
    const hanging = Layer.succeed(
      MembershipRepo,
      partial<MembershipRepo["Service"]>({ findActiveMembershipsByUserId: () => Effect.never }),
    );
    const abort = new AbortController();
    const pending = signedGet(signedInApp(hanging), MEMBERSHIPS, {
      headers: SESSION_COOKIE_HEADER,
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 20);
    await pending;
    expect(captured).toEqual([]);
  });
});
