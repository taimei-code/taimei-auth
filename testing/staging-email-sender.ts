import { Layer } from "effect";
import { UNDELIVERABLE_EMAIL_DOMAIN } from "../db/testing/dev-accounts";
import { EmailSender, emailSenderLive } from "../src/email/sender";
import { type NonProductionEmail, recordingEmailSenderService } from "./sent-links";

type EmailSenderService = EmailSender["Service"];

const isUndeliverableAddress = (email: string) =>
  email.toLowerCase().endsWith(UNDELIVERABLE_EMAIL_DOMAIN);

export const emailSenderByRecipient = (
  recordingSender: EmailSenderService,
  deliveringSender: EmailSenderService,
): EmailSenderService => {
  const senderFor = (email: string) =>
    isUndeliverableAddress(email) ? recordingSender : deliveringSender;
  return EmailSender.of({
    send: (mail) => senderFor(mail.to).send(mail),
    sendSecurityNotice: (notice) => senderFor(notice.to).sendSecurityNotice(notice),
  });
};

export const stagingEmail: NonProductionEmail = {
  sender: Layer.succeed(
    EmailSender,
    emailSenderByRecipient(recordingEmailSenderService, emailSenderLive),
  ),
  recordsEmailTo: isUndeliverableAddress,
};
