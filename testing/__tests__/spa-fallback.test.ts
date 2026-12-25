import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Hono } from "hono";
import { tempDirs } from "../../src/__tests__/config-invariant-helpers";
import { buildSpaFallbackHandler } from "../spa-fallback";

const FIXTURE_HTML = "<!DOCTYPE html><html><body>spa-fixture</body></html>";

const newDir = tempDirs();

const buildApp = () => {
  const indexPath = join(
    newDir("spa-fallback-test-", { "index.html": FIXTURE_HTML }),
    "index.html",
  );
  const app = new Hono();
  app.get("/auth/*", buildSpaFallbackHandler(indexPath));
  app.get("/account/*", buildSpaFallbackHandler(indexPath));
  return app;
};

describe("spa-fallback", () => {
  test("拡張子なし path は index.html の内容を text/html で返す", async () => {
    const res = await buildApp().request("/account/members");

    expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([
      200,
      "text/html; charset=UTF-8",
      FIXTURE_HTML,
    ]);
  });

  test.each([
    ["存在しない asset (/auth/app.js)", "/auth/app.js"],
    ["dot を含む画面 path の亜種 (末尾が拡張子に見える)", "/account/v1.2"],
    ["相対 traversal", "/account/../secret.txt"],
    [
      "encoded traversal (pathname は encoded のまま末尾 .txt 扱い)",
      "/account/%2e%2e%2fsecret.txt",
    ],
  ])("%s は 404 (handler は固定 index.html 以外を配信しない)", async (_name, path) => {
    const res = await buildApp().request(path);
    expect(res.status).toBe(404);
  });
});
