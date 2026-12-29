import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { EmailSender, type Mail, type SecurityNotice } from "../../src/email/sender";
import { toDisplayText } from "../../src/email/sanitize";
import { emailSenderByRecipient } from "../staging-email-sender";

type Delivery = readonly [kind: string, email: string];

const spySender = (deliveries: Delivery[]) => {
  const deliver = (mail: Mail | SecurityNotice) =>
    Effect.sync(() => void deliveries.push([mail._tag, mail.to]));
  return EmailSender.of({ send: deliver, sendSecurityNotice: deliver });
};

const mailsTo = (to: string): Mail[] => [
  { _tag: "Welcome", to, userName: toDisplayText("利用者") },
  { _tag: "MagicLink", to, url: "https://auth.example/verify" },
  {
    _tag: "Invitation",
    to,
    url: "https://auth.example/verify",
    companyName: toDisplayText("事業所"),
    inviter: { name: toDisplayText("招待した人"), email: toDisplayText("inviter@example.org") },
    roleLabel: "メンバー",
  },
];

const noticesTo = (to: string): SecurityNotice[] => [
  { _tag: "MfaEnabled", to },
  { _tag: "MfaDisabled", to },
  { _tag: "PasskeyChanged", to, change: "registered", providerName: "Windows Hello" },
];

const sendAllKindsTo = (email: string) => {
  const recorded: Delivery[] = [];
  const sent: Delivery[] = [];
  const sender = emailSenderByRecipient(spySender(recorded), spySender(sent));
  Effect.runSync(
    Effect.all([
      ...mailsTo(email).map(sender.send),
      ...noticesTo(email).map(sender.sendSecurityNotice),
    ]),
  );
  return { recorded: recorded.map(([kind]) => kind), sent: sent.map(([kind]) => kind) };
};

const ALL_KINDS = [
  "Welcome",
  "MagicLink",
  "Invitation",
  "MfaEnabled",
  "MfaDisabled",
  "PasskeyChanged",
];

describe("staging のメールは、届かない domain の開発用アカウント宛てだけを記録し、ほかは送る", () => {
  test.each(["dev-owner@example.com", "Dev-Owner@Example.COM"])(
    `%s 宛ての ${ALL_KINDS.length} 種のメールは記録し、送り手に渡さない`,
    (email) => {
      expect(sendAllKindsTo(email)).toEqual({ recorded: ALL_KINDS, sent: [] });
    },
  );

  test.each(["someone@example.org", "someone@sub.example.com", "example.com@example.org"])(
    `%s 宛ての ${ALL_KINDS.length} 種のメールは送り手に渡し、記録しない`,
    (email) => {
      expect(sendAllKindsTo(email)).toEqual({ recorded: [], sent: ALL_KINDS });
    },
  );
});
