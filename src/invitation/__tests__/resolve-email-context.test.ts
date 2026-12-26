import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { UserRepo } from "../../repositories";
import { resolveInvitationEmailContext } from "../../email/dispatch-magic-link";

const { it } = dbSuite("rec-test-");

const VERIFY = "/api/auth/magic-link/verify?token=tok-123&callbackURL=";
const magicLinkUrl = (callbackURL: string) =>
  `http://auth.taimei-code.localhost:3100${VERIFY}${encodeURIComponent(callbackURL)}`;
const acceptPage = (token: string) => `/auth/signup/accept-invitation?invitation_token=${token}`;

const CONTEXT = {
  companyName: "rec-test-co-rec",
  inviter: { name: "招待 花子", email: "rec-test-rec-inviter@example.com" },
  roleLabel: "管理者",
};

const invited = Effect.fnUntraced(function* (role: "OWNER" | "ADMIN" | "MEMBER", name: string) {
  const w = yield* world("rec");
  const inviter = yield* w.db.seedUser("rec-inviter", { name });
  const { token } = yield* w.invite({ role, invitedByUserId: inviter.id });
  return token;
});

describe("resolveInvitationEmailContext", () => {
  it.each([
    ["受諾画面の path", (token: string) => magicLinkUrl(acceptPage(token))],
    [
      "戻り先の組を持つ受諾画面の path",
      (token: string) =>
        magicLinkUrl(
          `${acceptPage(token)}&service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2F`,
        ),
    ],
    [
      "受諾画面でない https の URL",
      (token: string) =>
        magicLinkUrl(`https://app.taimei-code.com/dashboard?invitation_token=${token}`),
    ],
    [
      "受諾画面でない相対 path",
      (token: string) => magicLinkUrl(`/account?invitation_token=${token}`),
    ],
    [
      "相対の Magic Link の URL",
      (token: string) => `${VERIFY}${encodeURIComponent(acceptPage(token))}`,
    ],
  ])("callbackURL が%sなら、招待の事業所名・招待者・role の表示名を返す", function* ([, urlOf]) {
    const context = yield* resolveInvitationEmailContext(
      urlOf(yield* invited("ADMIN", "招待 花子")),
    );
    expect<unknown>(context).toEqual(CONTEXT);
  });

  it.each([
    ["OWNER", "オーナー"],
    ["MEMBER", "メンバー"],
  ] as const)("role が %s の招待の roleLabel は %s", function* ([role, label]) {
    const context = yield* resolveInvitationEmailContext(
      magicLinkUrl(acceptPage(yield* invited(role, "招待 花子"))),
    );
    expect(context?.roleLabel).toBe(label);
  });

  it("招待者の名前の見えない制御文字は除く", function* () {
    const token = yield* invited("MEMBER", "招待\r\n花子\u202E");
    const context = yield* resolveInvitationEmailContext(magicLinkUrl(acceptPage(token)));
    expect<string | undefined>(context?.inviter?.name).toBe("招待花子");
  });

  it("招待した人のアカウントが消えた後は、招待者を null で返す", function* () {
    const w = yield* world("gone");
    const inviter = yield* w.db.seedUser("gone-inviter");
    const { token } = yield* w.invite({ role: "MEMBER", invitedByUserId: inviter.id });
    yield* UserRepo.use((users) => users.deleteUser(inviter.id));

    const context = yield* resolveInvitationEmailContext(magicLinkUrl(acceptPage(token)));

    expect(context?.inviter).toBeNull();
  });

  it.each([
    ["invitation_token が無い", () => "/account"],
    ["token の招待が無い", () => acceptPage("no-such-token")],
    [
      "javascript: の URL である",
      (token: string) => `javascript:alert(1)?invitation_token=${token}`,
    ],
  ])("callbackURL に%sなら、招待の文脈を返さない", function* ([, callbackOf]) {
    const callbackURL = callbackOf(yield* invited("ADMIN", "招待 花子"));
    expect(yield* resolveInvitationEmailContext(magicLinkUrl(callbackURL))).toBeNull();
  });
});
