import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { fakeFlagshipWith } from "../../../testing/feature-flags";
import { TEST_FLAG_REGISTRY } from "../../__tests__/test-feature-flag-registry";
import type { UserRepo } from "../../account/ports";
import type { AuthApi } from "../../auth-service";
import {
  authLayer,
  runOk,
  sessionOf,
  signedOut,
  userOf,
  userRepoLayer,
} from "../../membership/__tests__/test-layers";
import { releasedFeaturesFor } from "../feature-flag-http-api";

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
      userRepoLayer([{ ...userOf("u1", "u1@example.com"), lastUsedCompanyId: "listed" }]),
    );

    expect([await releasedFor(listedUser), await releasedFor(signedOut())]).toEqual([
      { example: true, pilot: true },
      { example: true, pilot: false },
    ]);
  });
});
