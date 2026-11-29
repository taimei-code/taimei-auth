import { describe, expect, test } from "bun:test";
import { parseMfaRegistrationState } from "../policy";

describe("parseMfaRegistrationState (MFA 登録状態の 3 状態)", () => {
  test("行なしは未登録", () => {
    expect(parseMfaRegistrationState(undefined)).toEqual({ _tag: "Unregistered" });
  });

  test("verifiedAt NULL は登録済み未有効で、読んだ行を持つ", () => {
    const row = { verifiedAt: null, enrollmentId: "e1" };
    expect(parseMfaRegistrationState(row)).toEqual({ _tag: "Unverified", row });
  });

  test("verifiedAt 非 NULL は有効で、読んだ行を持つ", () => {
    const row = { verifiedAt: new Date("2026-01-01T00:00:00Z"), enrollmentId: "e1" };
    expect(parseMfaRegistrationState(row)).toEqual({ _tag: "Enabled", row });
  });
});
