import { describe, expect, test } from "bun:test";
import {
  usesNonProductionRedirectHosts,
  REDIRECT_HOSTS_NOT_SWAPPED_IN_WORKER,
  serveOnlyWithNonProductionRedirectHosts,
} from "../non-production-redirect-hosts-check";
import {
  OUTSIDE_PRODUCTION_ONLY_MESSAGE,
  serveOnlyOutsideProduction,
} from "../serve-only-outside-production";

const servedRequests: string[] = [];

const app = {
  fetch: async (req: Request) => {
    servedRequests.push(new URL(req.url).pathname);
    return new Response("served");
  },
};

const healthRequest = () => new Request("http://localhost/health");

const withAppEnv = (APP_ENV: string | undefined) => () =>
  serveOnlyOutsideProduction<{ APP_ENV?: string }, undefined>(app).fetch(
    healthRequest(),
    { APP_ENV },
    undefined,
  );

const withRedirectHostsSwapped = (swapped: boolean) => () =>
  serveOnlyWithNonProductionRedirectHosts<undefined, undefined>(() => swapped, app).fetch(
    healthRequest(),
    undefined,
    undefined,
  );

describe("本番以外の entry は、動いてよい条件の時だけ app に request を渡す", () => {
  test("bun test は bunfig の preload で redirect 先の allowlist が差し替わっている", () => {
    expect(usesNonProductionRedirectHosts()).toBe(true);
  });

  test.each([
    ["APP_ENV が production", withAppEnv("production"), OUTSIDE_PRODUCTION_ONLY_MESSAGE],
    ["APP_ENV が誤記", withAppEnv("prodution"), OUTSIDE_PRODUCTION_ONLY_MESSAGE],
    ["APP_ENV が未設定", withAppEnv(undefined), OUTSIDE_PRODUCTION_ONLY_MESSAGE],
    [
      "allowlist が差し替わっていない",
      withRedirectHostsSwapped(false),
      REDIRECT_HOSTS_NOT_SWAPPED_IN_WORKER,
    ],
  ])("%s なら、app を呼ばずに 500 と拒んだ理由を返す", async (_, send, reason) => {
    servedRequests.length = 0;

    const response = await send();

    expect([response.status, await response.text()]).toEqual([500, reason]);
    expect(servedRequests).toEqual([]);
  });

  test.each([
    ["APP_ENV が development", withAppEnv("development")],
    ["APP_ENV が test", withAppEnv("test")],
    ["APP_ENV が staging", withAppEnv("staging")],
    ["allowlist が差し替わっている", withRedirectHostsSwapped(true)],
  ])("%s なら、app に渡す", async (_, send) => {
    servedRequests.length = 0;

    expect(await (await send()).text()).toBe("served");
    expect(servedRequests).toEqual(["/health"]);
  });
});
