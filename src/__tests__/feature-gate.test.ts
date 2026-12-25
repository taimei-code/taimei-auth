import { describe, expect, test } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
} from "effect/http-api";
import { fakeFlagshipWith } from "../../testing/feature-flags";
import { Authenticated, CurrentActor } from "../account/actor-contract";
import { FeatureGate, featureGatesOf, gate as productionGate } from "../feature-flag-contract";
import { featureGateLayer, releasedFeatures } from "../feature-flags";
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

const gatedApp = () => {
  const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
  const calls = { handler: 0, declaredBeforeGate: 0 };
  const handled = () => Effect.sync(() => `handled ${++calls.handler}`);
  const handlers = HttpApiBuilder.group(GatedApi, "gated", (group) =>
    group.handle("everyone", handled).handle("companies", handled).handle("unnamed", handled),
  );
  const declaredBeforeGate = Layer.succeed(DeclaredBeforeGate, (httpEffect) =>
    Effect.suspend(() => {
      calls.declaredBeforeGate++;
      return httpEffect;
    }),
  );
  const stubAuthenticated = Layer.succeed(StubAuthenticated, (httpEffect) =>
    Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      Effect.provideService(httpEffect, CurrentActor, {
        id: "u1",
        email: "u1@example.com",
        lastUsedCompanyId: request.headers[COMPANY_HEADER] ?? null,
      }),
    ),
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
  return { calls, flags, post };
};

const UNAVAILABLE = { status: 403, body: { _tag: "FeatureUnavailable" } };

describe("flag で守った endpoint は、要求のたびに flag を評価して公開と停止を決める", () => {
  test("on の間は handler の応答を返し、off にした次の要求は FeatureUnavailable を返して、handler も gate より前に宣言した middleware も走らせない", async () => {
    const { calls, flags, post } = gatedApp();

    const first = await post("/everyone");
    await flags.off("example");
    const second = await post("/everyone");

    expect([first, second]).toEqual([{ status: 200, body: "handled 1" }, UNAVAILABLE]);
    expect(calls).toEqual({ handler: 1, declaredBeforeGate: 1 });
  });

  test("事業所だけ on の flag で守った endpoint は、現在の事業所がリストにある actor だけを通す", async () => {
    const { flags, post } = gatedApp();
    await flags.onlyFor("pilot", ["listed"]);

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
    const { calls, post } = gatedApp();

    expect([(await post("/unnamed")).status, calls.handler]).toEqual([500, 0]);
  });
});

test("公開中の機能は、全体の flag を actor の事業所によらず、事業所の flag をリストの事業所の actor にだけ true で返す", async () => {
  const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
  const released = () =>
    Effect.runPromise(
      Effect.all([
        releasedFeatures(TEST_FLAG_REGISTRY, undefined),
        releasedFeatures(TEST_FLAG_REGISTRY, { lastUsedCompanyId: "listed" }),
      ]).pipe(Effect.provide(flags.layer)),
    );

  const everyone = await released();
  await flags.onlyFor("pilot", ["listed"]);
  await flags.onlyFor("example", ["listed"]);

  expect([everyone, await released()]).toEqual([
    [
      { example: true, pilot: true },
      { example: true, pilot: true },
    ],
    [
      { example: false, pilot: false },
      { example: false, pilot: true },
    ],
  ]);
});

class CompanyGated extends HttpApiGroup.make("company").add(
  HttpApiEndpoint.post("act", "/act", { success: Schema.String }).pipe(gate("pilot")),
) {}

class Authenticatable extends CompanyGated.middleware(Authenticated) {}

type NeedsNothingOutside<Group> = [HttpApiGroup.MiddlewareServices<Group>] extends [never]
  ? true
  : false;

test("本番の registry に無い名前と、actor を渡さない group の事業所の flag は、型検査で落ちる (型の検査は typecheck が行う)", () => {
  const gateUnregisteredFlag = () =>
    // @ts-expect-error 本番の gate は registry に登録した名前だけを受ける
    productionGate(UNREGISTERED_FLAG);
  // @ts-expect-error 事業所の flag の middleware は CurrentActor を要る
  const withoutActor: NeedsNothingOutside<typeof CompanyGated> = true;
  const withActor: NeedsNothingOutside<typeof Authenticatable> = true;

  expect([gateUnregisteredFlag, withoutActor, withActor]).toHaveLength(3);
});
