import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect } from "effect";
import { Story } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { AuthAppNoDeps } from "../auth/main";
import { authRouteAt } from "./auth-app-play";

describe("root は起動の時に公開中の機能を 1 回読む", () => {
  test.each([
    "/auth/mfa",
    "/auth/error",
    "/auth/no-such-page",
  ])("%s を開くと、公開中の機能を 1 回読み、読むまでは何も公開していない", async (href) => {
    const before = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(AuthAppNoDeps, { route: authRouteAt(href) });
        s.expectExact(LoadReleasedFeatures);
        const releasedFeatures = s.model.releasedFeatures;
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
        return releasedFeatures;
      }),
    );
    expect(before).toEqual(NOTHING_RELEASED);
  });

  test("公開中の機能を読み終えると、読んだ値を持つ", async () => {
    const after = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(AuthAppNoDeps, { route: authRouteAt("/auth/error") });
        s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
        return s.model.releasedFeatures;
      }),
    );
    expect(after).toEqual(NOTHING_RELEASED);
  });
});
