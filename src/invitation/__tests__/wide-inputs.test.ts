import { describe } from "bun:test";
import { Arbitrary, Schema } from "effect";
import { joined, oneOf, property } from "../../__tests__/wide-inputs";
import { auth } from "../../auth";
import { acceptInvitationPath, invitationTokenOf } from "../accept-path";
import { InvitableEmail } from "../invitation-contract";

const LONE_SURROGATE = /\p{Surrogate}/u;

describe("招待", () => {
  const isInvitable = Schema.is(InvitableEmail);
  const canReceiveMagicLink = (email: string) =>
    auth.api.signInMagicLink.options.body.safeParse({ email }).success;
  const PIECES = ["..", "example", "com", "co", "x.y", ...Array.from("aZ9_'+-.@%! \"é")] as const;
  const emails = Arbitrary.all([
    joined([...PIECES], 6),
    oneOf(["example.com", ""]),
    joined([...PIECES], 6),
  ]).pipe(Arbitrary.map(([local, knownDomain, domain]) => `${local}@${knownDomain || domain}`));

  property(
    "招待できる email と、Magic Link を送れる email は、長さの上限を除いて同じ",
    emails,
    (email) => isInvitable(email) === canReceiveMagicLink(email),
    isInvitable,
  );

  property(
    "招待のリンクから取り出す token は、作る時に渡した token と同じ",
    Arbitrary.all([
      Arbitrary.schema(Schema.String.check(Schema.isBetweenLength(1, 40))),
      oneOf([
        "",
        "https://app.taimei-code.com/a?b=c&d",
        "https://app.taimei-code.com/?invitation_token=x",
      ]),
    ]),
    ([token, redirect_url]) => {
      const target =
        redirect_url === "" ? undefined : ({ service_name: "taimei", redirect_url } as const);
      return (
        LONE_SURROGATE.test(token) ||
        invitationTokenOf(acceptInvitationPath({ invitation_token: token, target })) === token
      );
    },
  );
});
