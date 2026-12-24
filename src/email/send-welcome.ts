import { Effect } from "effect";
import { ACCOUNT_HOME_PATH } from "../account-paths";
import { accountPageUrl, getAppName, getWelcomeFromEmail, renderAndSendEmail } from "./client";
import type { DisplayText } from "./sanitize";
import { welcomeEmail } from "./welcome";

export const sendWelcomeEmail = Effect.fnUntraced(function* (email: string, userName: DisplayText) {
  const appName = getAppName();
  yield* renderAndSendEmail({
    from: getWelcomeFromEmail(),
    to: email,
    subject: `${appName} へようこそ！`,
    body: welcomeEmail({ appName, userName, accountHomeUrl: accountPageUrl(ACCOUNT_HOME_PATH) }),
    kind: "welcome",
  });
});
