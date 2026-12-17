import { describe, expect, test } from "bun:test";
import { CompanyId } from "@taimei-code/auth-client/consumer-api";
import { Schema } from "effect";
import { generateCompanyId } from "../../db/repositories/company";
import { DEV_ACCOUNTS } from "../../db/testing/dev-accounts";

const isContractCompanyId = Schema.is(CompanyId);

describe("auth ホストが作る事業所 id は、consumer の API 契約の CompanyId が受け付ける形である", () => {
  test("generateCompanyId が作る id", () => {
    expect(isContractCompanyId(generateCompanyId())).toBe(true);
  });

  test("開発用の事業所の id", () => {
    expect(
      DEV_ACCOUNTS.companies.map(({ id }) => id).filter((id) => !isContractCompanyId(id)),
    ).toEqual([]);
  });
});
