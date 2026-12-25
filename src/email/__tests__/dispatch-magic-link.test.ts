import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { invitationLogLine } from "../../../testing/local-delivery-log";
import { magicLinkUrlFor } from "../../../testing/sent-links";
import { observing } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { followMagicLink, loginWithMagicLink } from "../../__tests__/session-helpers";

const { it } = dbSuite("dispatch-magic-link-");

const CALLBACK_WITH_ENCODED_QUERY =
  "https://app.example.com/dashboard?next=%2Fx%3Fa%3D1%26b%3D2%23top&rate=100%25";

describe("送った Magic Link を開くと、callbackURL へそのまま移る", () => {
  it.each([
    [
      "ログインの endpoint",
      (email: string) => loginWithMagicLink({ email, callbackURL: CALLBACK_WITH_ENCODED_QUERY }),
    ],
    [
      "server の AuthApi.signInMagicLink",
      (email: string) =>
        Effect.flatMap(magicLinkUrlFor(email, CALLBACK_WITH_ENCODED_QUERY), followMagicLink),
    ],
  ])("%sから送った link は、符号化した query の callbackURL を保つ", function* ([, open]) {
    const { owner } = yield* world("callback");

    const login = yield* open(owner.email);

    expect(login.location?.toString()).toBe(CALLBACK_WITH_ENCODED_QUERY);
  });

  it("& を含む redirect_url を持つ招待の受諾の URL は、招待のメールとして送り、開くと redirect_url を保つ", function* () {
    const w = yield* world("invitation");
    const { email, token } = yield* w.invite();
    const redirectUrl = "https://app.example.com/dashboard?a=1&b=2";
    const search = new URLSearchParams({
      invitation_token: token,
      service_name: "taimei",
      redirect_url: redirectUrl,
    });
    const callbackURL = `${process.env.AUTH_SERVICE_URL}/auth/signup/accept-invitation?${search}`;

    const { value: link, logs } = yield* observing(magicLinkUrlFor(email, callbackURL));
    const login = yield* followMagicLink(link);

    expect(logs).toContain(invitationLogLine(email, link));
    expect(login.location?.searchParams.get("redirect_url")).toBe(redirectUrl);
  });
});
