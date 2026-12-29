import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Hono } from "hono";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { runInBackground, withWaitUntil } from "../../background";
import { DbError } from "../../errors";
import { NotFound } from "../../failures";
import {
  CONTINUE,
  type MiddlewareDecision,
  respondWith,
  type RouteEffect,
  runMiddleware,
  runRoute,
} from "../run-route";

const { exceptions: captured } = recordSentry();
const boom = new Error("boom");
const dbCause = new Error("db timeout");

const routed = (program: RouteEffect<Response>) =>
  new Hono().get("/x", (c) => runRoute(c, program)).request("/x");

describe("runRoute", () => {
  test("成功は program が返した Response そのもの", async () => {
    const response = new Response("ok");
    expect(await routed(Effect.succeed(response))).toBe(response);
  });

  test("失敗の class は、その status の JSON にして Sentry に送らない", async () => {
    const res = await routed(Effect.fail(new NotFound()));
    expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([
      404,
      "application/json",
      '{"_tag":"NotFound"}',
    ]);
    expect(captured).toEqual([]);
  });

  test.each<readonly [string, RouteEffect<Response>, unknown, string]>([
    ["境界の失敗", Effect.fail(new DbError({ cause: dbCause })), dbCause, "warning"],
    ["Effect.die の defect", Effect.die(boom), boom, "error"],
    [
      "program の中の同期 throw",
      Effect.sync(() => {
        throw boom;
      }),
      boom,
      "error",
    ],
    [
      "interrupt",
      Effect.interrupt,
      expect.objectContaining({ message: expect.stringMatching(/[Ii]nterrupt/) }),
      "error",
    ],
  ])(
    "%s は text の 500 にし、method と path を付けて Sentry に送る",
    async (_, program, sent, level) => {
      const res = await routed(program);
      expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([
        500,
        "text/plain; charset=UTF-8",
        "Internal Server Error",
      ]);
      expect(captured).toEqual<unknown>([
        [sent, { level, tags: { handler: "runRoute" }, extra: { method: "GET", path: "/x" } }],
      ]);
    },
  );

  test("effect は Die と同じ Cause にある Fail も defect に変えるので、client-facing の失敗と finalizer の defect が同じ Cause に入ると 500 を返し、2 つとも Sentry に送る", async () => {
    const res = await routed(
      Effect.fail(new NotFound()).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            throw boom;
          }),
        ),
      ),
    );
    expect([res.status, await res.text()]).toEqual([500, "Internal Server Error"]);
    expect(captured.map(([e]) => e)).toEqual([new NotFound(), boom]);
  });

  test("catalog 外の形の failure は fail-open (200) にせず 500 + Sentry", async () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- catalog の外の failure が届いた時の守りを試すため、型の外の値を RouteError として渡す
    const rogue = { _tag: "Rogue" } as unknown as NotFound;
    expect((await routed(Effect.fail(rogue))).status).toBe(500);
    expect(captured[0]?.[0]).toBe(rogue);
  });

  test("program が c.header() で staged した header は error 応答にも載る", async () => {
    const app = new Hono().get("/x", (c) =>
      runRoute(
        c,
        Effect.sync(() => c.header("Cache-Control", "private, no-store")).pipe(
          Effect.andThen(Effect.fail(new NotFound())),
        ),
      ),
    );
    const res = await app.request("/x");
    expect([res.status, res.headers.get("cache-control"), res.headers.get("content-type")]).toEqual(
      [404, "private, no-store", "application/json"],
    );
  });

  test("program が切り離した処理は、scheduler をまたいだ後でも、応答の後まで生かす相手に渡る", async () => {
    const collected: Promise<unknown>[] = [];
    const program = Effect.sleep("1 millis").pipe(
      Effect.andThen(runInBackground(Effect.void)),
      Effect.as(new Response("ok")),
    );
    const res = await withWaitUntil(
      (promise) => void collected.push(promise),
      () => Promise.resolve(routed(program)),
    );
    expect(res.status).toBe(200);
    expect(collected).toHaveLength(1);
  });
});

describe("runMiddleware", () => {
  test.each<readonly [string, RouteEffect<MiddlewareDecision>, number, string]>([
    ["CONTINUE は next() に進む", Effect.succeed(CONTINUE), 200, "handled"],
    [
      "respondWith はその response で打ち切る",
      Effect.succeed(respondWith(new Response("blocked", { status: 401 }))),
      401,
      "blocked",
    ],
    ["失敗は runRoute と同じ応答になる", Effect.fail(new NotFound()), 404, '{"_tag":"NotFound"}'],
  ])("%s", async (_, program, status, body) => {
    const app = new Hono();
    app.use("*", (c, next) => runMiddleware(c, next, program));
    app.get("/x", (c) => c.text("handled"));
    const res = await app.request("/x");
    expect([res.status, await res.text()]).toEqual([status, body]);
  });
});
