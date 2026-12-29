import { describe, expect, test } from "bun:test";
import { Cause, Effect, Exit, Layer } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { healthRepoLayer, ttlStorePingLayer } from "../../__tests__/test-layers";
import { DbError, TtlStoreError } from "../../errors";
import type { TtlStore } from "../../ttl-store-service";
import type { HealthRepo } from "../../repositories";
import { probeHealth } from "../probe";

const { exceptions: captured } = recordSentry();
const run = (db: Layer.Layer<HealthRepo>, ttl: Layer.Layer<TtlStore>) =>
  Effect.runPromiseExit(probeHealth().pipe(Effect.provide(Layer.mergeAll(db, ttl))));

const pgDown = new Error("pg down");
const doDown = new Error("do unreachable");
const dbOk = healthRepoLayer(() => Effect.void);
const ttlOk = ttlStorePingLayer(() => Effect.void);
const dbNg = healthRepoLayer(() => new DbError({ cause: pgDown }));
const ttlNg = ttlStorePingLayer(() => new TtlStoreError({ cause: doDown }));
const reportOf = (cause: Error, check: "db" | "ttlStore") => [
  cause,
  expect.objectContaining({ level: "warning", tags: { handler: "health", check } }),
];

describe("probeHealth", () => {
  test.each([
    ["両方の成功", dbOk, ttlOk, "ok", "ok", "ok", []],
    ["DB の失敗", dbNg, ttlOk, "degraded", "error", "ok", [reportOf(pgDown, "db")]],
    ["TTL store の失敗", dbOk, ttlNg, "degraded", "ok", "error", [reportOf(doDown, "ttlStore")]],
    [
      "両方の失敗",
      dbNg,
      ttlNg,
      "degraded",
      "error",
      "error",
      [reportOf(pgDown, "db"), reportOf(doDown, "ttlStore")],
    ],
  ] as const)(
    "%sは check ごとの結果にし、失敗した check の cause だけを Sentry に送る",
    async (_, db, ttl, status, dbResult, ttlStore, reports) => {
      expect(await run(db, ttl)).toEqual(
        Exit.succeed({ status, checks: { db: dbResult, ttlStore } }),
      );
      expect(captured).toEqual<unknown>(expect.arrayContaining(reports));
      expect(captured).toHaveLength(reports.length);
    },
  );

  test("defect は畳まず Exit failure のまま、Sentry は probe 内で呼ばれない", async () => {
    const defect = new Error("bug");
    const exit = await run(
      healthRepoLayer(() => Effect.die(defect)),
      ttlOk,
    );
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(defect);
    expect(captured).toEqual([]);
  });
});
