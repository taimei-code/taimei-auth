import { describe, expect, test } from "bun:test";
import { CompanyId } from "@taimei-code/auth-client/consumer-api";
import { Effect, Schema } from "effect";
import { generateCompanyId } from "../../db/repositories/company";
import { DEV_ACCOUNTS, seedDevAccounts } from "../../db/testing/dev-accounts";
import { expectConsumerSeesAnActiveCompanyAndItsRole } from "../../src/__tests__/consumer-company-view";
import { dbSuite } from "../../src/__tests__/scenario";

const P = "tdcc-test-";
const { it } = dbSuite(P);

const isContractCompanyId = Schema.is(CompanyId);

describe("本番以外で使う事業所と利用者は、consumer の API 契約を満たす", () => {
  test("auth ホストが作る事業所と開発用の事業所の id は、CompanyId が受け付ける形である", () => {
    const ids = [generateCompanyId(), ...DEV_ACCOUNTS.companies.map(({ id }) => id)];

    expect(ids.filter((id) => !isContractCompanyId(id))).toEqual([]);
  });

  it("開発用アカウントのそれぞれは、ACTIVE な所属のどれかを現在の事業所とその role として見せる", function* () {
    yield* Effect.promise(seedDevAccounts);
    for (const devUser of DEV_ACCOUNTS.users) {
      yield* expectConsumerSeesAnActiveCompanyAndItsRole(P, devUser.id);
    }
  });
});
