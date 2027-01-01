import { describe, expect } from "bun:test";
import { HtmlLocator } from "effect/ui/html/testing";

import { answer, it, wire } from "../../shared/__tests__/screen";
import { openAuthApp } from "./auth-app";

const SESSION = "GET /api/auth/get-session";
const ACCEPT = "POST /api/account/accept-invitation";
const MAGIC_LINK = "POST /api/auth/sign-in/magic-link";

const EMAIL_FIELD = HtmlLocator.label("メールアドレス");
const SIGN_UP_LINK = HtmlLocator.role("link", { name: "新規登録" });
const WAITING = HtmlLocator.role("status");

const REDIRECT_A = "https://app.taimei-code.com/a";
const REDIRECT_B = "https://app.taimei-code.com/b";

const signInSearch = (redirectUrl: string) =>
  new URLSearchParams({ service_name: "taimei", redirect_url: redirectUrl }).toString();

const acceptUrl = (invitationToken: string, redirectUrl: string) =>
  `/auth/signup/accept-invitation?invitation_token=${invitationToken}&${signInSearch(redirectUrl)}`;

const acceptedResponse = () => Response.json({ ok: true, company_id: "company-1" });

describe("招待の受諾の画面", () => {
  it.each([
    ["token と redirect_url", "token-2"],
    ["redirect_url だけ", "token-1"],
  ])(
    "%s が違う URL へ移ると、前の受諾が済むのを待ってから受諾を送り直し、後の受諾の成功だけで新しい戻り先へ移る",
    function* ([, nextToken]) {
      const api = wire({});
      const accept = api.hold(ACCEPT);
      const { ui, left, go } = yield* openAuthApp(acceptUrl("token-1", REDIRECT_A), api);
      yield* ui.sees(WAITING);
      expect(api.bodyOf(ACCEPT)).toEqual({ invitation_token: "token-1" });
      yield* go(acceptUrl(nextToken, REDIRECT_B));
      expect(api.countOf(ACCEPT)).toBe(1);
      yield* accept.answer(acceptedResponse());
      expect(left).toEqual([]);
      expect(api.countOf(ACCEPT)).toBe(2);
      expect(api.bodyOf(ACCEPT)).toEqual({ invitation_token: nextToken });
      yield* accept.answer(acceptedResponse());
      expect(left).toEqual([{ _tag: "ReplaceDocument", href: REDIRECT_B }]);
    },
  );

  it("戻り先を持たない受諾の URL は、受諾の後に /account へ移る", function* () {
    const api = wire({ [ACCEPT]: acceptedResponse });
    const { left } = yield* openAuthApp(
      "/auth/signup/accept-invitation?invitation_token=token-1",
      api,
    );
    expect(left).toEqual([{ _tag: "ReplaceDocument", href: "/account" }]);
  });

  it("session が無いと、受諾を送らずに共通のログイン画面へ離れる", function* () {
    const api = wire({ [SESSION]: answer(null) });
    const { left } = yield* openAuthApp(acceptUrl("token-1", REDIRECT_A), api);
    expect(left).toEqual([{ _tag: "LeaveToSignIn" }]);
    expect(api.countOf(ACCEPT)).toBe(0);
  });
});

describe("同じ画面へ、query だけが違う URL で移る", () => {
  it("redirect_url が違うと画面を作り直し、link と Magic Link の callback が新しい query になる", function* () {
    const api = wire({ [MAGIC_LINK]: answer({ status: true }) });
    const { ui, go } = yield* openAuthApp(`/auth?${signInSearch(REDIRECT_A)}`, api);
    yield* ui.type(EMAIL_FIELD, "user@example.com");
    yield* go(`/auth?${signInSearch(REDIRECT_B)}`);
    yield* ui.expect(EMAIL_FIELD).toHaveValue("");
    yield* ui
      .expect(SIGN_UP_LINK)
      .toHaveAttribute("href", `/auth/signup?${signInSearch(REDIRECT_B)}`);
    yield* ui.type(EMAIL_FIELD, "user@example.com");
    yield* ui.submit(HtmlLocator.role("form"));
    expect(api.bodyOf(MAGIC_LINK)).toEqual({
      email: "user@example.com",
      callbackURL: REDIRECT_B,
    });
  });

  it("宣言していない query だけが違う時は、入力中のメールアドレスを保つ", function* () {
    const search = signInSearch(REDIRECT_A);
    const { ui, go } = yield* openAuthApp(`/auth?${search}`, wire({}));
    yield* ui.type(EMAIL_FIELD, "user@example.com");
    yield* go(`/auth?${search}&error=signin_failed`);
    yield* ui.expect(EMAIL_FIELD).toHaveValue("user@example.com");
  });
});
