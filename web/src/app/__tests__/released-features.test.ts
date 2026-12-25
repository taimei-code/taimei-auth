import { expect } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Layer } from "effect";

import { LoadReleasedFeatures } from "../released-features";
import { answer, it, type Reply, wire } from "../../shared/__tests__/screen";

it.each<readonly [string, Reply]>([
  ["500 を返す", () => new Response(null, { status: 500 })],
  ["公開中の機能を返す", answer(NOTHING_RELEASED)],
])("公開している機能の読み出しは、API が%sと公開中の機能の値になる", function* ([, reply]) {
  const api = wire({ "GET /api/released-features": reply });
  const load = LoadReleasedFeatures.layer.pipe(Layer.provide(api.layer));
  const released = yield* LoadReleasedFeatures.make().effect.pipe(Effect.provide(load));
  expect(released).toEqual(NOTHING_RELEASED);
  expect(api.countOf("GET /api/released-features")).toBe(1);
});
