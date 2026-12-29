import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { AcceptInvitationSearch, acceptInvitationPath, invitationTokenOf } from "../accept-path";

const PAGE = "/auth/signup/accept-invitation?invitation_token=inv%2F%2Babc";
const target = {
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/dashboard",
} as const;

describe("受諾画面の URL", () => {
  test.each([
    ["組なし", undefined, PAGE],
    [
      "組あり",
      target,
      `${PAGE}&service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2Fdashboard`,
    ],
  ])(
    "%sで作った path は、web の route の schema と token の読み出しで元の値に戻る",
    (_, given, expected) => {
      const path = acceptInvitationPath({ invitation_token: "inv/+abc", target: given });
      const search = Object.fromEntries(new URL(path, "http://localhost").searchParams);

      expect<string>(path).toBe(expected);
      expect(Schema.decodeSync(AcceptInvitationSearch)(search)).toEqual({
        invitation_token: "inv/+abc",
        ...given,
      });
      expect(invitationTokenOf(path)).toBe("inv/+abc");
      expect(invitationTokenOf(`https://auth.taimei-code.com${path}`)).toBe("inv/+abc");
    },
  );

  test.each([
    ["token の無い URL", "https://app.taimei-code.com/dashboard"],
    ["http・https でない scheme", "javascript:alert(1)?invitation_token=tok"],
    ["URL として読めない値", "http://"],
  ])("%s は token を返さない", (_, callbackUrl) => {
    expect(invitationTokenOf(callbackUrl)).toBeNull();
  });
});
