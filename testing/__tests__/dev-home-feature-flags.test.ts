import { beforeAll, describe, expect, test } from "bun:test";
import { DEV_HOME_PATH, TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { buildTestApp } from "../../src/__tests__/test-app";
import { requireLocalDatabase } from "../../db/testing/local-database";
import { prepareNonProductionTables } from "../../db/testing/non-production-tables";
import { FEATURE_FLAGS_BINDING } from "../../src/feature-flags";
import { devHomeRoutes } from "../dev-home";
import { fakeFlagship } from "../feature-flags";
import { mountNonProductionRoutes } from "../non-production-routes";
import { recordingEmail } from "../sent-links";
import { requestInBrowser } from "./in-browser";
import { AUTH_HOST_ORIGIN } from "./origins";
import { devHomePropsOf } from "./page-props-of";
import { jsonPost } from "../../src/__tests__/scenario";

const FEATURE_FLAGS_PAGE = `${DEV_HOME_PATH}/feature-flags`;

const appWith = (mountStatic: Parameters<typeof buildTestApp>[0]) =>
  requestInBrowser(buildTestApp(mountStatic), crypto.randomUUID());

const devEnvironmentApp = () =>
  appWith((honoApp) =>
    honoApp.route(
      "/",
      devHomeRoutes({ ...recordingEmail, localFlagStoreApp: FEATURE_FLAGS_BINDING }),
    ),
  );

const stagingApp = () => appWith((honoApp) => honoApp.route("/", devHomeRoutes(recordingEmail)));

const e2eEntryApp = () =>
  appWith(
    mountNonProductionRoutes({
      recordsEmailTo: recordingEmail.recordsEmailTo,
      featureFlags: fakeFlagship(),
    }),
  );

beforeAll(() => prepareNonProductionTables(requireLocalDatabase(process.env.DATABASE_URL)));

const featureFlagsHrefOf = async (app: ReturnType<typeof appWith>, url: string) =>
  devHomePropsOf(await (await app(url)).text()).featureFlagsHref;

describe("手元の置き場の app を渡す開発環境の開発者ホームは、フィーチャーフラグの link に、要求と同じ port の localhost の Local Explorer を渡す", () => {
  test.each(["3100", "4200"])(
    "port %s で開いた開発者ホームの link は、同じ port を指す",
    async (port) => {
      const query = new URLSearchParams({
        service_name: "accounts",
        redirect_url: "http://localhost:3100/account",
      });
      const url = `http://auth.taimei-code.localhost:${port}${DEV_HOME_PATH}?${query}`;

      expect(await featureFlagsHrefOf(devEnvironmentApp(), url)).toBe(
        `http://localhost:${port}/cdn-cgi/local/explorer/flagship/FLAGS`,
      );
    },
  );
});

describe("手元の置き場の app を渡さない入口の開発者ホームは、フィーチャーフラグの link を出さない", () => {
  test.each([
    ["staging", stagingApp],
    ["偽物の Flagship を渡す E2E", e2eEntryApp],
  ])(
    "%s の入口の開発者ホームの page props に、フィーチャーフラグの link が無い",
    async (_, app) => {
      expect(await featureFlagsHrefOf(app(), DEV_HOME_PATH)).toBeNull();
    },
  );
});

describe("どの入口の本番以外の route にも、開発者ホームのフィーチャーフラグのページの route が無い", () => {
  test.each([
    ["開発環境", devEnvironmentApp],
    ["staging", stagingApp],
    ["偽物の Flagship を渡す E2E", e2eEntryApp],
  ])(
    "%s の入口の route は、ページの GET と、auth ホストの Origin から送った POST に 404 を返す",
    async (_, app) => {
      const request = app();
      const post = {
        method: "POST",
        headers: { origin: AUTH_HOST_ORIGIN },
        body: new URLSearchParams({ flag: "pass-key", state: "off" }),
      };

      const statuses = [request(FEATURE_FLAGS_PAGE), request(FEATURE_FLAGS_PAGE, post)];

      expect((await Promise.all(statuses)).map(({ status }) => status)).toEqual([404, 404]);
    },
  );
});
describe("本番以外の入口のフィーチャーフラグの試験 API と診断", () => {
  test("偽物の Flagship を渡す E2E の入口は、flag を既定に戻す要求に 200 を返す", async () => {
    const res = await e2eEntryApp()(`${TESTING_PATH}/feature-flags/reset`, jsonPost({}));

    expect(res.status).toBe(200);
  });

  test("手元の置き場の app を渡す開発環境の入口は、診断で任意の key を問うと 200 と、入口の評価の結果を返す (試験の runtime の Flagship の偽物は、切り替えていない key を全体 on と評価する)", async () => {
    const request = appWith(
      mountNonProductionRoutes({
        recordsEmailTo: recordingEmail.recordsEmailTo,
        localFlagStoreApp: FEATURE_FLAGS_BINDING,
      }),
    );

    const res = await request(`${TESTING_PATH}/feature-flags/qa-example`);

    expect([res.status, await res.text()]).toEqual([200, JSON.stringify({ on: true })]);
  });
});
