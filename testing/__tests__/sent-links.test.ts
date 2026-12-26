import { describe, expect, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { EmailSender, emailSenderLive, type Mail } from "../../src/email/sender";
import { toDisplayText } from "../../src/email/sanitize";
import { recordingEmailSender, takeLatestSentLink, takeSentLink } from "../sent-links";

const EMAIL = "sent-links-test@example.com";
const RETURN_TO = "http://localhost:3000/after-sign-in";
const invitationTo = (url: string): Mail => ({
  _tag: "Invitation",
  to: EMAIL,
  url,
  companyName: toDisplayText("Acme"),
  inviter: { name: toDisplayText("Owner"), email: toDisplayText("owner@example.com") },
  roleLabel: "メンバー",
});
const magicLinkTo = (callbackURL: string, token = "t") =>
  `http://localhost:3100/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL })}`;
const magicLinkMail = (url: string): Mail => ({ _tag: "MagicLink", to: EMAIL, url });

describe("試験の環境で送ったメールの URL を、宛先と戻り先で取り出す", () => {
  test("ログインの Magic Link の後に同じ宛先へ招待のメールを送っても、戻り先が一致するログインの URL を返す", async () => {
    const loginUrl = magicLinkTo(RETURN_TO);
    const invitationUrl = magicLinkTo("http://localhost:3100/auth/signup/accept-invitation");
    const taken = await Effect.runPromise(
      Effect.gen(function* () {
        const sender = yield* EmailSender;
        yield* sender.send(magicLinkMail(loginUrl));
        yield* sender.send(invitationTo(invitationUrl));
        return yield* takeSentLink(EMAIL, RETURN_TO);
      }).pipe(Effect.provide(recordingEmailSender)),
    );
    expect(taken).toBe(loginUrl);
  });

  test("取り出しても、同じ宛先に送った他の戻り先の URL は残す", async () => {
    const invitationReturnTo = "http://localhost:3100/auth/signup/accept-invitation";
    const invitationUrl = magicLinkTo(invitationReturnTo);
    const left = await Effect.runPromise(
      Effect.gen(function* () {
        const sender = yield* EmailSender;
        yield* sender.send(magicLinkMail(magicLinkTo(RETURN_TO)));
        yield* sender.send(invitationTo(invitationUrl));
        yield* takeSentLink(EMAIL, RETURN_TO);
        return yield* takeSentLink(EMAIL, invitationReturnTo);
      }).pipe(Effect.provide(recordingEmailSender)),
    );
    expect(left).toBe(invitationUrl);
  });

  test("同じ宛先と戻り先に 2 回送ると、2 回取り出せて、新しいものから渡す", async () => {
    const first = magicLinkTo(RETURN_TO, "first");
    const second = magicLinkTo(RETURN_TO, "second");
    const taken = await Effect.runPromise(
      Effect.gen(function* () {
        const sender = yield* EmailSender;
        yield* sender.send(magicLinkMail(first));
        yield* sender.send(magicLinkMail(second));
        return [yield* takeSentLink(EMAIL, RETURN_TO), yield* takeSentLink(EMAIL, RETURN_TO)];
      }).pipe(Effect.provide(recordingEmailSender)),
    );
    expect(taken).toEqual([second, first]);
  });

  test("宛先だけで取り出すと、戻り先が違っても最後に送ったものから 1 通ずつ渡し、ほかの宛先に送ったものは渡さない", async () => {
    const mailed = "sent-links-test-latest@example.com";
    const other = "sent-links-test-other@example.com";
    const first = magicLinkTo(RETURN_TO, "first");
    const second = magicLinkTo("http://localhost:3100/auth/signup/accept-invitation", "second");
    const taken = await Effect.runPromise(
      Effect.gen(function* () {
        const sender = yield* EmailSender;
        yield* sender.send({ ...magicLinkMail(first), to: mailed });
        yield* sender.send({ ...invitationTo(second), to: mailed });
        yield* sender.send({ ...magicLinkMail(magicLinkTo(RETURN_TO, "other")), to: other });
        const urls = yield* Effect.replicateEffect(takeLatestSentLink(mailed), 3);
        yield* takeLatestSentLink(other);
        return urls;
      }).pipe(Effect.provide(recordingEmailSender)),
    );
    expect(taken).toEqual([second, first, undefined]);
  });

  test("送っていない宛先と戻り先で取り出すと、何も返さない", async () => {
    const taken = await Effect.runPromise(
      takeSentLink("sent-links-test-never-sent@example.com", RETURN_TO),
    );
    expect(taken).toBeUndefined();
  });
});

test("記録用の sender は本番のメールの送信を呼ばない", async () => {
  const liveSends = (["send", "sendSecurityNotice"] as const).map((method) =>
    spyOn(emailSenderLive, method),
  );
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sender = yield* EmailSender;
        yield* sender.send({ _tag: "Welcome", to: EMAIL, userName: toDisplayText("Someone") });
        yield* sender.send(magicLinkMail(magicLinkTo(RETURN_TO)));
        yield* sender.send(invitationTo(magicLinkTo(RETURN_TO)));
        yield* sender.sendSecurityNotice({ _tag: "MfaEnabled", to: EMAIL });
        yield* sender.sendSecurityNotice({ _tag: "MfaDisabled", to: EMAIL });
        yield* sender.sendSecurityNotice({
          _tag: "PasskeyChanged",
          to: EMAIL,
          change: "registered",
          providerName: null,
        });
      }).pipe(Effect.provide(recordingEmailSender)),
    );
    expect(liveSends.map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
  } finally {
    for (const spy of liveSends) spy.mockRestore();
  }
});
