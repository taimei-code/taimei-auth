import { br, button, type EmailBody, paragraph, section } from "./layout";
import type { DisplayText } from "./sanitize";

export const welcomeEmail = (props: {
  appName: string;
  userName: DisplayText;
  accountHomeUrl: string;
}): EmailBody => ({
  appName: props.appName,
  preview: `${props.appName} へようこそ！アカウント作成が完了しました`,
  logo: "shown",
  title: props.userName === "" ? "ようこそ、" : `ようこそ、${props.userName} さん`,
  intro: [
    `${props.appName} へのご登録ありがとうございます。`,
    br,
    "アカウントの作成が完了しました。",
  ],
  main: [button(props.accountHomeUrl, "アカウント管理画面へ")],
  footer: [
    section(
      "unstyled",
      paragraph("secondary", "ご不明な点がございましたら、", br, "お気軽にお問い合わせください。"),
    ),
  ],
});
