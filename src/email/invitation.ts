import {
  br,
  button,
  type EmailBody,
  fallbackUrl,
  mailLink,
  paragraph,
  section,
  strong,
  urlLink,
} from "./layout";
import type { DisplayText } from "./sanitize";
import { INVITATION_EXPIRES_IN_SECONDS } from "../invitation-expiry";

const EXPIRES_IN_HOURS = INVITATION_EXPIRES_IN_SECONDS / 60 / 60;

export type Inviter = { readonly name: DisplayText; readonly email: DisplayText };

export const invitationTitle = ({
  inviter,
  companyName,
}: {
  inviter: Inviter | null;
  companyName: DisplayText;
}): string => {
  const from = inviter === null ? "" : `${inviter.name || inviter.email} さんから`;
  return `${from}「${companyName}」への招待`;
};

const inviterLine = ({ name, email }: Inviter): string =>
  name === "" ? `${email} さんから` : `${name} さん (${email}) から`;

export const invitationEmail = (props: {
  url: string;
  appName: string;
  companyName: DisplayText;
  inviter: Inviter | null;
  inviteeEmail: string;
  roleLabel: string;
  supportEmail: string;
  abuseUrl: string;
}): EmailBody => ({
  appName: props.appName,
  preview: invitationTitle(props),
  logo: "hidden",
  title: "事業所への招待",
  intro: [
    ...(props.inviter === null ? [] : [inviterLine(props.inviter), br]),
    `「${props.companyName}」への参加 (${props.roleLabel}) に招待されています。`,
  ],
  main: [
    button(props.url, "招待を受諾する"),
    paragraph("expiryNotice", `この招待リンクは${EXPIRES_IN_HOURS}時間有効です`),
    section(
      "detail",
      paragraph(
        "secondary",
        "この招待は ",
        strong(props.inviteeEmail),
        " 宛です。",
        br,
        "受諾には同じメールアドレスでのログインが必要です。",
      ),
    ),
  ],
  footer: [
    section(
      "unstyled",
      paragraph(
        "smallSecondary",
        "ボタンが機能しない場合は、以下の URL をブラウザに貼り付けてください。 URL が auth.taimei-code.com で始まることを確認してください。",
      ),
      fallbackUrl(props.url),
    ),
    section(
      "closingNote",
      paragraph(
        "smallSecondary",
        "招待に心当たりがない場合は、このメールを無視してください。",
        br,
        "不審なメールは ",
        mailLink(props.supportEmail),
        " までご連絡ください。",
        br,
        "IT 管理者向け SPF/DKIM 情報: ",
        urlLink(props.abuseUrl),
      ),
    ),
  ],
});
