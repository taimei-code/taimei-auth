import { expect, test } from "bun:test";
import { acceptInvitationPath } from "../accept-path";
import type { SignInPurpose } from "../../sign-in-params";

const ordinary: Extract<SignInPurpose, { type: "Ordinary" }> = {
  type: "Ordinary",
  target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
};

// @ts-expect-error 通常のログインの値は invitation_token を持たない
type _Token = (typeof ordinary)["invitation_token"];

// @ts-expect-error 戻り先の組は必須の key で、渡さない書き方は書けない
const _withoutTarget: Parameters<typeof acceptInvitationPath>[0] = { invitation_token: "tok" };

test("受諾画面の path は、組が無いことを undefined で明示して組み立てる (型の検査は typecheck が行う)", () => {
  expect(acceptInvitationPath({ invitation_token: "tok", target: undefined })).toBe(
    "/auth/signup/accept-invitation?invitation_token=tok",
  );
  expect(ordinary).not.toHaveProperty("invitation_token");
});
