import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { fakeFlagshipWith } from "../../../testing/feature-flags";
import { TEST_FLAG_REGISTRY } from "../../__tests__/test-feature-flag-registry";
import type { UserRepo } from "../../repositories";
import type { AuthApi } from "../../auth-service";
import { FEATURE_FLAG_REGISTRY } from "../../feature-flag-registry";
import {
  authLayer,
  runOk,
  sessionOf,
  signedIn,
  signedOut,
  userRepoLayer,
  userRowOf,
} from "../../membership/__tests__/test-layers";
import { JSON_HEADERS } from "../client-facing-error";
import { releasedFeaturesFor } from "../feature-flag-http-api";
import { buildAppWith, freshSessionCookie } from "./helpers";

const REGISTERED_FLAGS = Object.keys(FEATURE_FLAG_REGISTRY).sort();

describe("公開中の機能の API の応答", () => {
  test.each([
    ["ログインしていない", signedOut()],
    ["ログインした", signedIn()],
  ])(
    "%s要求には 200 を返し、registry に登録したどの flag の真偽も含み、ほかの値を含まない",
    async (_, session) => {
      const res = await buildAppWith(session).request("/api/released-features", {
        headers: { ...JSON_HEADERS, ...freshSessionCookie() },
      });

      expect(res.status).toBe(200);
      const flags = Object.entries(await res.json<object>());
      expect(flags.map(([name]) => name).sort()).toEqual(REGISTERED_FLAGS);
      expect(flags.filter(([, released]) => typeof released !== "boolean")).toEqual([]);
    },
  );
});

describe("公開中の機能は、session があればその利用者の現在の事業所で事業所の flag を評価する", () => {
  const releasedFor = async (session: Layer.Layer<AuthApi | UserRepo>) => {
    const flags = fakeFlagshipWith(TEST_FLAG_REGISTRY);
    await flags.onlyFor("pilot", ["listed"]);
    return runOk(
      releasedFeaturesFor(TEST_FLAG_REGISTRY)(new Headers()).pipe(
        Effect.provide(Layer.mergeAll(session, flags.layer)),
      ),
    );
  };

  test("現在の事業所がリストにある利用者の session では事業所の flag が true、session が無ければ false", async () => {
    const listedUser = Layer.mergeAll(
      authLayer(() => sessionOf("u1")),
      userRepoLayer([userRowOf("u1", { lastUsedCompanyId: "listed" })]),
    );

    expect([await releasedFor(listedUser), await releasedFor(signedOut())]).toEqual([
      { example: true, pilot: true },
      { example: true, pilot: false },
    ]);
  });
});
