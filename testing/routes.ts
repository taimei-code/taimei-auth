import { TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { Effect, Schema } from "effect";
import { Hono } from "hono";
import { runRoute } from "../src/handlers/run-route";
import { createSignedInUser } from "./create-signed-in-user";
import { jsonRoute } from "./decode-body";
import { FeatureFlags } from "../src/feature-flags";
import type { FakeFlagship } from "./feature-flags";
import { setCurrentCompany } from "./set-current-company";
import {
  FeatureFlagEvaluationQuery,
  FeatureFlagResetRequest,
  SetCurrentCompanyRequest,
  SignedInUserRequest,
} from "./testing-contract";

export const testingApiRoutes = () =>
  new Hono()
    .post(`${TESTING_PATH}/signed-in-users`, jsonRoute(SignedInUserRequest, createSignedInUser))
    .post(
      `${TESTING_PATH}/current-company`,
      jsonRoute(SetCurrentCompanyRequest, setCurrentCompany),
    );

export const featureFlagRoutes = <S extends Schema.Codec<unknown, unknown, never, never>>(
  featureFlags: Pick<FakeFlagship, "reset"> & {
    readonly switchRequest: S;
    readonly switchFlag: (request: S["Type"]) => Promise<void>;
  },
) =>
  new Hono()
    .post(
      `${TESTING_PATH}/feature-flags/reset`,
      jsonRoute(FeatureFlagResetRequest, () =>
        Effect.sync(() => {
          featureFlags.reset();
          return { ok: true as const };
        }),
      ),
    )
    .post(
      `${TESTING_PATH}/feature-flags`,
      jsonRoute(featureFlags.switchRequest, (request) =>
        Effect.promise(async () => {
          await featureFlags.switchFlag(request);
          return { ok: true as const };
        }),
      ),
    );

export const featureFlagEvaluationRoutes = () =>
  new Hono().get(`${TESTING_PATH}/feature-flags/:flag`, (c) =>
    runRoute(
      c,
      Effect.gen(function* () {
        const { companyId } = yield* Schema.decodeEffect(FeatureFlagEvaluationQuery)(
          c.req.query(),
        ).pipe(Effect.orDie);
        const on = yield* FeatureFlags.use((flags) =>
          flags.isOn(c.req.param("flag"), companyId === undefined ? {} : { companyId }),
        );
        return c.json({ on });
      }),
    ),
  );
