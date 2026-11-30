import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
} from "effect/http-api";
import { type FakeFlagship, fakeFlagshipWith } from "../../testing/feature-flags";
import { CurrentActor } from "../account/actor-contract";
import { FeatureGate, featureGatesOf, gate as productionGate } from "../feature-flag-contract";
import { featureGateLayer, releasedFeatures } from "../feature-flags";
import { REPO_ROOT, TYPECHECK_TIMEOUT_MS, typecheckFixture } from "./config-invariant-helpers";
import { TEST_FLAG_REGISTRY, UNREGISTERED_FLAG } from "./test-feature-flag-registry";

const gate = featureGatesOf(TEST_FLAG_REGISTRY);

const COMPANY_HEADER = "x-test-company";

class DeclaredBeforeGate extends HttpApiMiddleware.Service<DeclaredBeforeGate>()(
  "test/DeclaredBeforeGate",
) {}

class StubAuthenticated extends HttpApiMiddleware.Service<
  StubAuthenticated,
  { provides: CurrentActor }
>()("test/StubAuthenticated") {}

class GatedGroup extends HttpApiGroup.make("gated")
  .add(
    HttpApiEndpoint.post("everyone", "/everyone", { success: Schema.String })
      .middleware(DeclaredBeforeGate)
      .pipe(gate("example")),
  )
  .add(
    HttpApiEndpoint.post("companies", "/companies", { success: Schema.String }).pipe(gate("pilot")),
  )
  .add(
    HttpApiEndpoint.post("unnamed", "/unnamed", { success: Schema.String }).middleware(FeatureGate),
  )
  .middleware(StubAuthenticated) {}

class GatedApi extends HttpApi.make("gated").add(GatedGroup) {}

type Calls = { handler: number; declaredBeforeGate: number };

const gatedApp = (flags: FakeFlagship<typeof TEST_FLAG_REGISTRY>) => {
  const calls: Calls = { handler: 0, declaredBeforeGate: 0 };
  const handlers = HttpApiBuilder.group(GatedApi, "gated", (group) =>
    group
      .handle("everyone", () => Effect.sync(() => `handled ${++calls.handler}`))
      .handle("companies", () => Effect.sync(() => `handled ${++calls.handler}`))
      .handle("unnamed", () => Effect.sync(() => `handled ${++calls.handler}`)),
  );
  const declaredBeforeGate = Layer.succeed(DeclaredBeforeGate, (httpEffect) =>
    Effect.suspend(() => {
      calls.declaredBeforeGate++;
      return httpEffect;
    }),
  );
  const stubAuthenticated = Layer.succeed(StubAuthenticated, (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const company = request.headers[COMPANY_HEADER];
      return yield* httpEffect.pipe(
        Effect.provideService(CurrentActor, {
          id: "u1",
          email: "u1@example.com",
          lastUsedCompanyId: company ?? null,
        }),
      );
    }),
  );
  const { handler } = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(GatedApi).pipe(
      Layer.provide(handlers),
      Layer.provide([declaredBeforeGate, stubAuthenticated, featureGateLayer]),
      Layer.provide(flags.layer),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  const post = async (path: string, company?: string) => {
    const response = await handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: company === undefined ? {} : { [COMPANY_HEADER]: company },
      }),
    );
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { calls, post };
};

const UNAVAILABLE = { status: 403, body: { _tag: "FeatureUnavailable" } };

describe("flag で守った endpoint は、要求のたびに flag を評価して公開と停止を決める", () => {
  test("全体 on の flag で守った endpoint は handler を走らせて応答を返す", async () => {
    const { calls, post } = gatedApp(fakeFlagshipWith(TEST_FLAG_REGISTRY));

    expect([await post("/everyone"), calls]).toEqual([
      { status: 200, body: "handled 1" },
      { handler: 1, declaredBeforeGate: 1 },
    ]);
  });

  test("全体 off の flag で守った endpoint は FeatureUnavailable を返し、handler と gate より前に宣言した middleware を走らせない", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    await flags.off("example");
    const { calls, post } = gatedApp(flags);

    expect([await post("/everyone"), calls]).toEqual([
      UNAVAILABLE,
      { handler: 0, declaredBeforeGate: 0 },
    ]);
  });

  test("1 つ目の要求の後に flag を off にすると、続く 2 つ目の要求は FeatureUnavailable を返す", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    const { post } = gatedApp(flags);

    const first = await post("/everyone");
    await flags.off("example");
    const second = await post("/everyone");

    expect([first, second]).toEqual([{ status: 200, body: "handled 1" }, UNAVAILABLE]);
  });

  test("flag の評価に失敗すると、守った endpoint は FeatureUnavailable を返す", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    flags.breakBinding();
    const { calls, post } = gatedApp(flags);

    expect([await post("/everyone"), calls.handler]).toEqual([UNAVAILABLE, 0]);
  });

  test("事業所だけ on の flag で守った endpoint は、現在の事業所がリストにある actor だけを通す", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    await flags.onlyFor("pilot", ["listed"]);
    const { post } = gatedApp(flags);

    expect([
      await post("/companies", "listed"),
      await post("/companies", "other"),
      await post("/companies"),
    ]).toEqual([{ status: 200, body: "handled 1" }, UNAVAILABLE, UNAVAILABLE]);
  });
});

describe("endpoint を守る flag の宣言の誤りは、拒む側に倒れる", () => {
  test("1 つの endpoint を 2 つの flag で守る宣言は、宣言の時に throw する", () => {
    const endpoint = HttpApiEndpoint.post("twice", "/twice", { success: Schema.String });

    expect(() => endpoint.pipe(gate("example"), gate("pilot"))).toThrow(
      "twice は flag example で守っている",
    );
  });

  test("守る flag の名前の無い gate の endpoint は、handler を走らせずに拒む", async () => {
    const { calls, post } = gatedApp(fakeFlagshipWith(TEST_FLAG_REGISTRY));

    const response = await post("/unnamed");

    expect([response.status, calls.handler]).toEqual([500, 0]);
  });
});

describe("公開中の機能は、registry のどの flag も評価の対象どおりに評価する (actor なし、リストの事業所の actor)", () => {
  const released = (flags: FakeFlagship<typeof TEST_FLAG_REGISTRY>) =>
    Effect.runPromise(
      Effect.all([
        releasedFeatures(TEST_FLAG_REGISTRY, undefined),
        releasedFeatures(TEST_FLAG_REGISTRY, { lastUsedCompanyId: "listed" }),
      ]).pipe(Effect.provide(flags.layer)),
    );

  test("全体 on の flag は true、全体 off の flag は false を返す", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    await flags.off("pilot");

    expect(await released(flags)).toEqual([
      { example: true, pilot: false },
      { example: true, pilot: false },
    ]);
  });

  test("事業所だけ on の事業所の flag は、リストの事業所の actor にだけ true を返す。全体の flag は actor の事業所で決まらない", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    await flags.onlyFor("pilot", ["listed"]);
    await flags.onlyFor("example", ["listed"]);

    expect(await released(flags)).toEqual([
      { example: false, pilot: false },
      { example: false, pilot: true },
    ]);
  });

  test("評価に失敗すると、どの flag も false を返す", async () => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    flags.breakBinding();

    expect(await released(flags)).toEqual([
      { example: false, pilot: false },
      { example: false, pilot: false },
    ]);
  });
});

describe("本番の registry に無い名前では endpoint を守れない", () => {
  test("本番の gate に登録していない名前を渡すと、型検査で落ちる (typecheck が固定する)", () => {
    const gateUnregisteredFlag = () =>
      // @ts-expect-error
      productionGate(UNREGISTERED_FLAG);
    expect(gateUnregisteredFlag).toBeFunction();
  });
});

describe("事業所の flag で守る endpoint は、actor を渡す group の中でなければ型検査で落ちる", () => {
  const fixtureOf = (groupMiddleware: string) => `
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Authenticated } from "${join(REPO_ROOT, "src/account/actor-contract")}";
import { featureGatesOf } from "${join(REPO_ROOT, "src/feature-flag-contract")}";
import { TEST_FLAG_REGISTRY } from "${join(REPO_ROOT, "src/__tests__/test-feature-flag-registry")}";
const gate = featureGatesOf(TEST_FLAG_REGISTRY);
class Probed extends HttpApiGroup.make("probed")
  .add(HttpApiEndpoint.post("act", "/act", { success: Schema.String }).pipe(gate("pilot")))${groupMiddleware} {}
export const requiresNothingOutside: [HttpApiGroup.MiddlewareServices<typeof Probed>] extends [never] ? true : false = true;
`;

  test(
    "Authenticated の無い group では型検査で落ち、Authenticated の付いた group では通る",
    () => {
      const withoutActor = typecheckFixture({
        prefix: "company-feature-gate-",
        fileName: "fixture.ts",
        source: fixtureOf(""),
      });
      const withActor = typecheckFixture({
        prefix: "company-feature-gate-",
        fileName: "fixture.ts",
        source: fixtureOf("\n  .middleware(Authenticated)"),
      });

      expect([withoutActor.output.includes("TS2322"), withActor]).toEqual([
        true,
        { exitCode: 0, output: "" },
      ]);
    },
    TYPECHECK_TIMEOUT_MS * 2,
  );
});
