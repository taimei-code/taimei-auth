import { describe, expect, test } from "bun:test";
import { Effect, type Layer } from "effect";
import { Hono } from "hono";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { mountSpaApi } from "../spa-http-api";
import { AuthApi } from "../../auth-service";
import { runBackground, withWaitUntil } from "../../background";
import { DbError } from "../../errors";
import { NotFound } from "../../failures";
import { CONTINUE, respondWith, runMiddleware, runRoute } from "../run-route";
import { provideAuthApi, stubAuthApi } from "./helpers";

const { exceptions: captured } = recordSentry();

const boom = new Error("boom");
const dbCause = new Error("db timeout");
const okResponse = new Response("ok");

function buildApp() {
  const app = new Hono();
  app.get("/ok", (c) => runRoute(c, Effect.succeed(okResponse)));
  app.get("/not-found", (c) => runRoute(c, Effect.fail(new NotFound())));
  app.get("/db", (c) => runRoute(c, Effect.fail(new DbError({ cause: dbCause }))));
  app.get("/die", (c) => runRoute(c, Effect.die(boom)));
  app.get("/throw", (c) =>
    runRoute(
      c,
      Effect.sync(() => {
        throw boom;
      }),
    ),
  );
  app.get("/interrupt", (c) => runRoute(c, Effect.interrupt));
  return app;
}

describe("runRoute", () => {
  test("成功は program が返した Response そのもの", async () => {
    const res = await buildApp().request("/ok");
    expect(res).toBe(okResponse);
  });

  test("failure は応答 (status / content-type / body)", async () => {
    const res = await buildApp().request("/not-found");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.text()).toBe('{"_tag":"NotFound"}');
  });

  test("boundary error は 500 と Sentry(cause の identity)", async () => {
    captured.length = 0;
    const res = await buildApp().request("/db");
    expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([
      500,
      "text/plain; charset=UTF-8",
      "Internal Server Error",
    ]);
    expect(captured.length).toBe(1);
    expect(captured[0]?.[0]).toBe(dbCause);
    expect(captured[0]?.[1]?.level).toBe("warning");
  });

  test("defect (Effect.die) は 500 と Sentry(原 Error、level error)、Promise は reject しない", async () => {
    captured.length = 0;
    const res = await buildApp().request("/die");
    expect(res.status).toBe(500);
    expect(captured[0]?.[0]).toBe(boom);
    expect(captured[0]?.[1]?.level).toBe("error");
  });

  test("program 内の同期 throw も defect として 500 と Sentry(原 Error)", async () => {
    captured.length = 0;
    const res = await buildApp().request("/throw");
    expect(res.status).toBe(500);
    expect(captured[0]?.[0]).toBe(boom);
  });

  test("interrupt は 500 と Cause.pretty を message に持つ Error", async () => {
    captured.length = 0;
    const res = await buildApp().request("/interrupt");
    expect([res.status, await res.text()]).toEqual([500, "Internal Server Error"]);
    expect(captured.length).toBe(1);
    expect(captured[0]?.[0]).toBeInstanceOf(Error);
    expect(captured[0]?.[0]).toHaveProperty("message", expect.stringMatching(/[Ii]nterrupt/));
  });

  test("effect は Die と同じ Cause にある Fail も defect に変えるので、client-facing の失敗と finalizer の defect が同じ Cause に入ると 500 を返し、2 つとも Sentry に送る", async () => {
    captured.length = 0;
    const app = new Hono();
    app.get("/both", (c) =>
      runRoute(
        c,
        Effect.fail(new NotFound()).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              throw boom;
            }),
          ),
        ),
      ),
    );
    const res = await app.request("/both");
    expect([res.status, await res.text()]).toEqual([500, "Internal Server Error"]);
    expect(captured.map(([e]) => e)).toEqual([new NotFound(), boom]);
  });

  test("catalog 外の形の failure は fail-open (200) にせず 500 + Sentry", async () => {
    captured.length = 0;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- catalog の外の failure が届いた時の守りを試すため、型の外の値を RouteError として渡す
    const rogue = { _tag: "Rogue" } as unknown as NotFound;
    const app = new Hono();
    app.get("/rogue", (c) => runRoute(c, Effect.fail(rogue)));
    const bad = await app.request("/rogue");
    expect(bad.status).toBe(500);
    expect(captured[0]?.[0]).toBe(rogue);
  });

  test("program が c.header() で staged した header は error 応答にも載る", async () => {
    const app = new Hono();
    app.get("/staged", (c) =>
      runRoute(
        c,
        Effect.sync(() => {
          c.header("Cache-Control", "private, no-store");
        }).pipe(Effect.flatMap(() => Effect.fail(new NotFound()))),
      ),
    );
    const res = await app.request("/staged");
    expect([res.status, res.headers.get("cache-control"), res.headers.get("content-type")]).toEqual(
      [404, "private, no-store", "application/json"],
    );
  });

  test("Sentry の context に method と path が載る", async () => {
    captured.length = 0;
    await buildApp().request("/die");
    expect(captured[0]?.[1]?.extra).toMatchObject({ method: "GET", path: "/die" });
  });

  test("program 内の runBackground は ALS carrier に登録される (Effect scheduler 越し)", async () => {
    const collected: Promise<unknown>[] = [];
    const p = Promise.resolve("bg");
    const app = new Hono();
    app.get("/bg", (c) =>
      runRoute(
        c,
        Effect.gen(function* () {
          yield* Effect.sleep("1 millis");
          runBackground(p);
          return c.json({ ok: true });
        }),
      ),
    );
    const res = await withWaitUntil(
      (promise) => {
        collected.push(promise);
      },
      () => app.request("/bg"),
    );
    expect(res.status).toBe(200);
    expect(collected).toEqual([p]);
  });
});

describe("runMiddleware", () => {
  test("program が CONTINUE を返すと next() に進む", async () => {
    const app = new Hono();
    app.use("*", (c, next) => runMiddleware(c, next, Effect.succeed(CONTINUE)));
    app.get("/x", (c) => c.text("handled"));
    expect(await (await app.request("/x")).text()).toBe("handled");
  });

  test("program が respondWith(response) を返すと、その response で打ち切り next() に進まない", async () => {
    const app = new Hono();
    app.use("*", (c, next) =>
      runMiddleware(c, next, Effect.succeed(respondWith(new Response("blocked", { status: 401 })))),
    );
    app.get("/x", (c) => c.text("handled"));
    const res = await app.request("/x");
    expect([res.status, await res.text()]).toEqual([401, "blocked"]);
  });

  test("failure は runRoute と同じ応答", async () => {
    const app = new Hono();
    app.use("*", (c, next) => runMiddleware(c, next, Effect.fail(new NotFound())));
    app.get("/x", (c) => c.text("handled"));
    const res = await app.request("/x");
    expect([res.status, await res.text()]).toEqual([404, '{"_tag":"NotFound"}']);
  });
});

describe("authApiLayer", () => {
  const buildSessionApp = (layer: Layer.Layer<AuthApi>) => {
    const app = new Hono();
    app.use("*", provideAuthApi(layer));
    app.get("/session", (c) =>
      runRoute(
        c,
        AuthApi.use((authApi) => authApi.getSession(c.req.raw.headers)).pipe(
          Effect.map((session) => c.json({ userId: session?.user.id ?? null })),
        ),
      ),
    );
    return app;
  };

  test("設定しない app は live の AuthApi を使い、cookie 無しの account route は 401", async () => {
    const app = new Hono();
    mountSpaApi(app);
    const res = await app.request("/api/account/memberships");
    expect([res.status, await res.text()]).toEqual([401, '{"_tag":"Unauthorized"}']);
  });

  test("設定した app は、その Layer の AuthApi で session を読む", async () => {
    const app = buildSessionApp(stubAuthApi({ id: "u-stub", email: "stub@example.com" }));
    const res = await app.request("/session");
    expect(await res.text()).toBe('{"userId":"u-stub"}');
  });
});
