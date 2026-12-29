import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { envForEachTest, fetchStub } from "../../__tests__/live-runner";
import { EmailError } from "../../errors";
import { EmailSender, EmailSenderLive, type Mail, type SecurityNotice } from "../sender";
import { toDisplayText } from "../sanitize";
import { decodeResendDelivery, type ResendDelivery } from "./resend-delivery";

const EXPECTED_DIR = join(import.meta.dir, "__fixtures__", "expected");
const expected = (file: string) => readFileSync(join(EXPECTED_DIR, file), "utf8");

const ENV = {
  AUTH_RESEND_KEY: "re_test",
  APP_NAME: "taimei",
  AUTH_SERVICE_URL: "https://auth.example.com",
  AUTH_SUPPORT_EMAIL: "support@example.com",
  AUTH_FROM_EMAIL_MAGIC_LINK: "login@example.com",
  AUTH_FROM_EMAIL_WELCOME: "welcome@example.com",
  AUTH_FROM_EMAIL_INVITATION: "invite@example.com",
  AUTH_FROM_EMAIL_SECURITY: "security@example.com",
  AUTH_ABUSE_INFO_URL: "https://example.com/security?a=1&b=2",
} as const;

let sent: ResendDelivery[] = [];
let resendApi: Mock<typeof fetch>;
envForEachTest(ENV);

beforeEach(() => {
  sent = [];
  setSystemTime(new Date(Date.UTC(2026, 5, 1)));
  resendApi = spyOn(globalThis, "fetch").mockImplementation(
    fetchStub(async (_input, init) => {
      sent.push(decodeResendDelivery(init?.body));
      return Response.json({ id: "sent-1" });
    }),
  );
});

afterEach(() => {
  resendApi.mockRestore();
  setSystemTime();
});

const isSecurityNotice = (mail: Mail | SecurityNotice): mail is SecurityNotice =>
  ["MfaEnabled", "MfaDisabled", "PasskeyChanged"].includes(mail._tag);

const sending = (mail: Mail | SecurityNotice) =>
  Effect.flatMap(EmailSender, (sender) =>
    isSecurityNotice(mail) ? sender.sendSecurityNotice(mail) : sender.send(mail),
  ).pipe(Effect.provide(EmailSenderLive));

const send = async (mail: Mail | SecurityNotice): Promise<ResendDelivery> => {
  await Effect.runPromise(sending(mail));
  expect(sent).toHaveLength(1);
  return sent[0]!;
};

const BOUNDARY_COMMENTS = /<!--(?: |\$|\/\$|html|head|body)-->/g;
const withoutBoundaryComments = (html: string) => html.replace(BOUNDARY_COMMENTS, "");

const EXTERNAL_FONT_HOSTS = /fonts\.(googleapis|gstatic)\.com/;
const USER = "user@example.com";
const INVITATION = {
  _tag: "Invitation",
  to: "invitee+<x>@example.com",
  url: "https://auth.example.com/api/auth/magic-link/verify?token=x&y=1",
  companyName: toDisplayText(`<script>"株式会社&'"`),
  inviter: { name: toDisplayText("佐藤 <i>"), email: toDisplayText("sato+a@example.com") },
  roleLabel: "管理者",
} as const;

const EMAILS: {
  name: string;
  file: string;
  from: string;
  subject: string;
  mail: Mail | SecurityNotice;
}[] = [
  {
    name: "magic link",
    file: "magic-link",
    from: "login@example.com",
    subject: "taimei へのログインリンク",
    mail: {
      _tag: "MagicLink",
      to: USER,
      url: "https://auth.example.com/api/auth/magic-link/verify?token=a&b=<c>",
    },
  },
  {
    name: "tag を含む表示名の welcome",
    file: "welcome",
    from: "welcome@example.com",
    subject: "taimei へようこそ！",
    mail: { _tag: "Welcome", to: USER, userName: toDisplayText(`山田 <b>"&'`) },
  },
  {
    name: "表示名が空の welcome",
    file: "welcome-no-name",
    from: "welcome@example.com",
    subject: "taimei へようこそ！",
    mail: { _tag: "Welcome", to: USER, userName: toDisplayText("") },
  },
  {
    name: "tag を含む名前の招待",
    file: "invitation",
    from: "invite@example.com",
    subject: `[taimei] 佐藤 <i> さんから「<script>"株式会社&'"」への招待`,
    mail: INVITATION,
  },
  {
    name: "MFA の有効化の通知",
    file: "mfa-enabled",
    from: "security@example.com",
    subject: "[taimei] 多要素認証 (MFA) を有効にしました",
    mail: { _tag: "MfaEnabled", to: USER },
  },
  {
    name: "MFA の無効化の通知",
    file: "mfa-disabled",
    from: "security@example.com",
    subject: "[taimei] 多要素認証 (MFA) を無効にしました",
    mail: { _tag: "MfaDisabled", to: USER },
  },
  {
    name: "パスキーの登録の通知",
    file: "passkey-registered",
    from: "security@example.com",
    subject: "[taimei] パスキーを登録しました",
    mail: {
      _tag: "PasskeyChanged",
      to: USER,
      change: "registered",
      providerName: "Google パスワードマネージャー",
    },
  },
  {
    name: "提供元が表に無いパスキーの削除の通知",
    file: "passkey-deleted-unknown-provider",
    from: "security@example.com",
    subject: "[taimei] パスキーを削除しました",
    mail: { _tag: "PasskeyChanged", to: USER, change: "deleted", providerName: null },
  },
];

describe("送るメール", () => {
  test.each(EMAILS)(
    "$name は、差出人・宛先・件名・HTML・text が期待の値で、外部の font を読まない",
    async ({ file, from, subject, mail }) => {
      const payload = await send(mail);

      expect(payload.from).toBe(from);
      expect(payload.to).toEqual(mail.to);
      expect(payload.subject).toBe(subject);
      expect(withoutBoundaryComments(payload.html)).toBe(
        withoutBoundaryComments(expected(`${file}.html`)),
      );
      expect(payload.text).toBe(expected(`${file}.txt`));
      expect(payload.html).not.toMatch(EXTERNAL_FONT_HOSTS);
    },
  );

  test("パスキーの通知の提供元の名前の tag は HTML に tag のまま出ず、text には文字として出る", async () => {
    const payload = await send({
      _tag: "PasskeyChanged",
      to: USER,
      change: "registered",
      providerName: "<b>提供元</b>",
    });

    expect(payload.html).not.toContain("<b>提供元</b>");
    expect(payload.text).toContain("<b>提供元</b>");
  });

  test.each([
    [
      "招待した人のアカウントが消えた後の招待は、招待した人に触れず",
      null,
      "「Acme」への招待",
      "「Acme」への参加 (管理者) に招待されています。",
    ],
    [
      "名前が空の人からの招待は、名前の代わりにメールアドレスを書き",
      { ...INVITATION.inviter, name: toDisplayText("") },
      "sato+a@example.com さんから「Acme」への招待",
      "sato+a@example.com さんから\n「Acme」への参加 (管理者) に招待されています。",
    ],
  ])("%s、空の名前を出さない", async (_, inviter, title, intro) => {
    const payload = await send({ ...INVITATION, companyName: toDisplayText("Acme"), inviter });

    expect(payload.subject).toBe(`[taimei] ${title}`);
    expect(payload.html).toContain(`>${title}<`);
    expect(payload.text).toStartWith(`事業所への招待\n\n${intro}\n`);
  });

  test("長い名前の絵文字の途中で preview が切れても、surrogate の片割れを送らない", async () => {
    const name = toDisplayText(`a${"😀".repeat(80)}`);

    const payload = await send({ ...INVITATION, inviter: { ...INVITATION.inviter, name } });

    expect(payload.html).not.toMatch(/\p{Surrogate}/u);
  });

  test("text は、利用者の入力の連続した空白を本文でも見出しでも 1 つにする", async () => {
    const invitation = await send({
      ...INVITATION,
      companyName: toDisplayText("株式会社  テスト"),
      inviter: { ...INVITATION.inviter, name: toDisplayText("Alice   Bob") },
    });
    sent = [];
    const welcome = await send({
      _tag: "Welcome",
      to: USER,
      userName: toDisplayText("Alice   Bob"),
    });

    expect(invitation.text).toContain("Alice Bob さん (sato+a@example.com) から");
    expect(invitation.text).toContain("「株式会社 テスト」への参加");
    expect(welcome.text.startsWith("ようこそ、ALICE BOB さん\n")).toBe(true);
  });

  test("Resend が失敗の応答を返すと、reject しなくても送信は EmailError で失敗する", async () => {
    resendApi.mockResolvedValue(
      Response.json(
        { name: "validation_error", message: "invalid from", statusCode: 422 },
        { status: 422 },
      ),
    );

    const failure = await Effect.runPromise(Effect.flip(sending({ _tag: "MfaEnabled", to: USER })));

    expect(failure).toBeInstanceOf(EmailError);
  });
});
