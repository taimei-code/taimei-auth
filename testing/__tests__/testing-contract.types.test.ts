import { expect, test } from "bun:test";
import type * as Sdk from "@taimei-code/auth-client-non-production";
import type { Effect, Schema } from "effect";
import type { TEST_FLAG_REGISTRY } from "../../src/__tests__/test-feature-flag-registry";
import type { createSignedInUser } from "../create-signed-in-user";
import type { setCurrentCompany } from "../set-current-company";
import type {
  featureFlagSwitchRequestOf,
  SetCurrentCompanyRequest,
  SignedInUserRequest,
} from "../testing-contract";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type SdkTestingClient = ReturnType<typeof Sdk.createTestingClient>;

const requestTypesMatch: Same<
  Schema.Schema.Type<typeof SignedInUserRequest>,
  Sdk.SignedInUserRequest
> = true;
const responseTypesMatch: Same<
  Effect.Success<ReturnType<typeof createSignedInUser>>,
  Sdk.SignedInUser
> = true;
const setCurrentCompanyRequestTypesMatch: Same<
  Schema.Schema.Type<typeof SetCurrentCompanyRequest>,
  Sdk.SetCurrentCompanyRequest
> = true;
const setCurrentCompanyResponseTypesMatch: Same<
  Effect.Success<ReturnType<typeof setCurrentCompany>>,
  Awaited<ReturnType<SdkTestingClient["setCurrentCompany"]>>
> = true;

test("server が decode する request の型と返す response の型は、SDK の型と同じ (typecheck で検査する)", () => {
  expect([
    requestTypesMatch,
    responseTypesMatch,
    setCurrentCompanyRequestTypesMatch,
    setCurrentCompanyResponseTypesMatch,
  ]).toEqual([true, true, true, true]);
});

// @ts-expect-error
const companyBothNewAndExisting: Sdk.SignedInUserRequest["companies"][number] = {
  role: "ADMIN",
  name: "Acme",
  companyId: "cmp_any",
};

test("SDK の型は、1 つの所属の要素に新しい事業所の名前と既存の事業所の識別子を並べて書けない (typecheck で検査する)", () => {
  expect(companyBothNewAndExisting.role).toBe("ADMIN");
});

const switchableFlagsAreRegisteredFlags: Same<
  Schema.Schema.Type<
    ReturnType<typeof featureFlagSwitchRequestOf<typeof TEST_FLAG_REGISTRY>>
  >["flag"],
  keyof typeof TEST_FLAG_REGISTRY
> = true;

test("試験 API の切り替えが受けるフラグの名前の型は、登録したフラグの型と同じ (typecheck で検査する)", () => {
  expect(switchableFlagsAreRegisteredFlags).toBe(true);
});
