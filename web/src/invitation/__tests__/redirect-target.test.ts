import { describe, expect, test } from "bun:test";

import { parseRedirectTarget, redirectUrlAfterAccept } from "../redirect-target";

const REDIRECT_URL = "https://app.taimei-code.com/dashboard";
const VALID = { service_name: "taimei", redirect_url: REDIRECT_URL };

describe("招待の戻り先の組", () => {
  test("有効な組は、そのまま送る組と受諾の後の行き先になる", () => {
    expect(parseRedirectTarget(VALID)).toEqual({
      service_name: "taimei",
      redirect_url: REDIRECT_URL,
    });
    expect(redirectUrlAfterAccept(VALID)).toBe(REDIRECT_URL);
  });

  test.each([
    ["組が無い", {}],
    ["allowlist 外", { service_name: "taimei", redirect_url: "https://evil.example.com/" }],
    ["service_name だけ", { service_name: "taimei" }],
    ["redirect_url だけ", { redirect_url: REDIRECT_URL }],
  ])("%sの組は送らず、受諾の後は /account へ移る", (_, search) => {
    expect(parseRedirectTarget(search)).toBeUndefined();
    expect(redirectUrlAfterAccept(search)).toBe("/account");
  });
});
