import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { buildTestApp } from "../../__tests__/test-app";
import { healthRepoLayer, ttlStorePingLayer } from "../../__tests__/test-layers";
import { DbError } from "../../errors";
import type { HealthRepo } from "../../repositories";
import { healthProgram } from "../health";
import { runProgramInRoute } from "./run-program-in-route";

recordSentry();

describe("GET /health", () => {
  test.each<readonly [number, HealthRepo["Service"]["pingDatabase"], string]>([
    [200, () => Effect.void, '{"status":"ok","checks":{"db":"ok","ttlStore":"ok"}'],
    [
      503,
      () => new DbError({ cause: new Error("pg down") }),
      '{"status":"degraded","checks":{"db":"error","ttlStore":"ok"}',
    ],
  ])(
    "%i の body は status・checks・version の順 (smoke 互換)",
    async (status, pingDatabase, head) => {
      const res = await runProgramInRoute(
        "/health",
        "http://localhost/health",
        healthProgram,
        Layer.mergeAll(
          healthRepoLayer(pingDatabase),
          ttlStorePingLayer(() => Effect.void),
        ),
      );
      expect(res.status).toBe(status);
      expect(await res.text()).toStartWith(`${head},"version":`);
    },
  );

  test("buildApp の catch-all (SPA fallback) より前に登録され JSON を返す", async () => {
    const app = buildTestApp((a) => a.get("*", (c) => c.text("spa")));
    const res = await app.request("http://localhost/health");
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).not.toBe("spa");
  });
});
