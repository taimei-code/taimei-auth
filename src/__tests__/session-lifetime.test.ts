import { afterEach, expect, setSystemTime } from "bun:test";
import { Effect } from "effect";
import { Hono } from "hono";
import { liveApp } from "../handlers/__tests__/helpers";
import { mountConsumerApi } from "../handlers/consumer-http-api";
import { dbSuite } from "./scenario";
import { createSessionFor } from "./session-helpers";
import { seedUser } from "./test-db";

const { it } = dbSuite("session-lifetime-");
afterEach(() => {
  setSystemTime();
});
const DAY_MS = 24 * 60 * 60 * 1000;
const consumerApp = () => {
  const app = new Hono();
  mountConsumerApi(app);
  return app;
};

it.each([
  ["consumer app からの確認", "/consumer-api/session", consumerApp],
  ["アカウント管理画面の API", "/api/account/memberships", liveApp],
] as const)("%s で毎日使っても、session はログインから 7 日で切れる", function* ([, path, appOf]) {
  const start = Date.now();
  const user = yield* seedUser(path.replaceAll("/", "-"));
  const { headers } = yield* createSessionFor(user.id);
  const cookie = headers.get("cookie") ?? "";
  const statusOn = (day: number) =>
    Effect.promise(async () => {
      setSystemTime(new Date(start + day * DAY_MS));
      return (await appOf().request(path, { headers: { cookie } })).status;
    });

  const days = [1, 2, 3, 4, 5, 6, 6.9, 7.1];
  expect(yield* Effect.forEach(days, statusOn)).toEqual([200, 200, 200, 200, 200, 200, 200, 401]);
});
