import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { AcceptInvitationSearch, acceptInvitationPath, invitationTokenOf } from "../accept-path";

const target = {
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/dashboard",
} as const;

describe("acceptInvitationPath", () => {
  test("組なしは invitation_token だけを載せる", () => {
    expect(acceptInvitationPath({ invitation_token: "inv/+abc", target: undefined })).toBe(
      `/auth/signup/accept-invitation?invitation_token=${encodeURIComponent("inv/+abc")}`,
    );
  });

  test("組ありは service_name と redirect_url も載せる", () => {
    const url = new URL(
      acceptInvitationPath({ invitation_token: "inv/+abc", target }),
      "http://localhost",
    );

    expect(url.pathname).toBe("/auth/signup/accept-invitation");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      invitation_token: "inv/+abc",
      ...target,
    });
  });

  test("作った URL の search を web の受諾の route の schema で読むと、同じ token と組に戻る", () => {
    const url = new URL(
      acceptInvitationPath({ invitation_token: "inv/+abc", target }),
      "http://localhost",
    );

    expect(Schema.decodeSync(AcceptInvitationSearch)(Object.fromEntries(url.searchParams))).toEqual(
      {
        invitation_token: "inv/+abc",
        ...target,
      },
    );
  });
});

describe("invitationTokenOf", () => {
  test.each([
    ["組なし", undefined],
    ["組あり", target],
  ])("%sで作った受諾画面の URL から、+ と / を含む token が元のまま戻る", (_, given) => {
    const path = acceptInvitationPath({ invitation_token: "inv/+abc", target: given });

    expect(invitationTokenOf(path)).toBe("inv/+abc");
    expect(invitationTokenOf(`https://auth.taimei-code.com${path}`)).toBe("inv/+abc");
  });

  test.each([
    ["token の無い URL", "https://app.taimei-code.com/dashboard"],
    ["http・https でない scheme", "javascript:alert(1)?invitation_token=tok"],
    ["URL として読めない値", "http://"],
  ])("%s は token を返さない", (_, callbackUrl) => {
    expect(invitationTokenOf(callbackUrl)).toBeNull();
  });
});
