import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { INVITE_REGION } from "../../shared/__tests__/invitations-answer";
import { ENABLED } from "../../shared/__tests__/enabled";
import {
  CreateInvitation,
  LoadInvitations,
  MemberInvitationsEvents,
  MemberInvitationsMessage,
  MemberInvitationsNoDeps,
  Reload,
  RevokeInvitation,
} from "../member-invitations";
import {
  EMAIL_INPUT,
  INVITATIONS_PROPS,
  INVITE,
  PENDING_REGION,
  pendingRowOf,
  REVOKE,
  ROLE_SELECT,
} from "./member-invitations-play";

const FIRST = {
  id: "invitation-1",
  email: "first@example.com",
  role: "MEMBER",
  expiresAtText: "2026/11/10 9:00:00",
} as const;
const SECOND = {
  ...FIRST,
  id: "invitation-2",
  email: "second@example.com",
  role: "ADMIN",
} as const;

const openedScene = (isCompanyChanging: boolean) =>
  Effect.map(HtmlScene.make(MemberInvitationsNoDeps, INVITATIONS_PROPS), (s) =>
    s.shared(PageOperations, { isCompanyChanging, isPageOperating: false }),
  );

type InvitationsScene = Effect.Success<ReturnType<typeof openedScene>>;

const scene = (body: (s: InvitationsScene) => void, isCompanyChanging = false) =>
  runScoped(Effect.map(openedScene(isCompanyChanging), body));

const FIRST_LOAD = { listNumber: 0, reload: Reload.Opened() };

const listed = (s: InvitationsScene, invitations: ReadonlyArray<typeof FIRST | typeof SECOND>) =>
  s.resolve(
    LoadInvitations,
    MemberInvitationsMessage.SucceededLoadInvitations({ ...FIRST_LOAD, invitations }),
  );

const spinner = Locator.className("animate-spin");
const BLOCKED = "aria-disabled";

describe("招待の form と招待中の一覧の画面", () => {
  test("招待の form と、役割と期限を添えた招待中の一覧を出す", async () => {
    await scene((s) => {
      listed(s, [FIRST, SECOND]);
      s.expect(INVITE_REGION).toExist();
      s.expect(EMAIL_INPUT).toHaveValue("");
      s.expect(ROLE_SELECT).toHaveValue("MEMBER");
      s.expect(HtmlLocator.role("option", { name: "オーナー" })).toBeAbsent();
      s.expect(INVITE).toHaveAttributes(ENABLED);
      s.expect(PENDING_REGION).toExist();
      s.expect(Locator.text("first@example.com")).toExist();
      s.expect(Locator.text("メンバー / 期限 2026/11/10 9:00:00")).toExist();
      s.expect(Locator.text("管理者 / 期限 2026/11/10 9:00:00")).toExist();
    });
  });

  test("招待中の一覧の欄は、読み込み中と、招待が 1 件も無い時は出さない", async () => {
    await scene((s) => {
      const showsNothing = () => {
        s.expect(PENDING_REGION).toBeAbsent();
        s.expect(HtmlLocator.role("alert")).toBeAbsent();
        s.expect(HtmlLocator.role("status")).toBeAbsent();
      };
      s.keepPending(LoadInvitations);
      showsNothing();
      listed(s, []);
      showsNothing();
    });
  });

  test.each([
    ["Unexpected", "招待中の一覧を取得できませんでした。"],
    [
      "TimedOut",
      "招待中の一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    ],
  ] as const)("招待中の一覧の取得が %s で失敗すると、取得できなかった旨を出す", async (failure, shown) => {
    await scene((s) => {
      s.resolve(
        LoadInvitations,
        MemberInvitationsMessage.FailedLoadInvitations({ ...FIRST_LOAD, failure }),
      );
      s.expect(HtmlLocator.role("alert")).toHaveText(shown);
      s.expect(PENDING_REGION).toBeAbsent();
    });
  });

  test.each([
    ["", "メールアドレスを入力してください。"],
    ["mail", "メールアドレスの形式が正しくありません。"],
    ["taro@example", "メールアドレスの形式が正しくありません。"],
    ["山田@example.co.jp", "メールアドレスの形式が正しくありません。"],
    [`${"a".repeat(309)}@example.com`, "メールアドレスの形式が正しくありません。"],
  ])("メールアドレスが「%s」のまま送ると、送らずに欄の下に誤りを出す", async (email, shown) => {
    await scene((s) => {
      listed(s, []);
      s.type(EMAIL_INPUT, email)
        .click(INVITE)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      s.expect(Locator.text(shown)).toExist();
    });
  });
});

describe("招待の送信中と取り消し中の画面", () => {
  test("送信中は、メールアドレスと役割の入力と「招待する」を止め、失敗すると入力を残して戻す", async () => {
    await scene((s) => {
      listed(s, [FIRST]);
      s.type(EMAIL_INPUT, "new@example.com").click(INVITE).keepPending(CreateInvitation);
      s.expect(EMAIL_INPUT).toBeDisabled();
      s.expect(ROLE_SELECT).toHaveAttribute(BLOCKED, "true");
      s.expect(INVITE).toHaveAttribute(BLOCKED, "true");
      s.expect(REVOKE).toHaveAttributes(ENABLED);
      s.resolve(
        CreateInvitation,
        MemberInvitationsMessage.FailedCreateInvitation({ failure: "Forbidden" }),
      ).emitted(
        MemberInvitationsEvents.Notified({ tone: "Error", text: "招待する権限がありません。" }),
      );
      s.expect(EMAIL_INPUT).toHaveAttributes(ENABLED);
      s.expect(EMAIL_INPUT).toHaveValue("new@example.com");
      s.expect(ROLE_SELECT).toHaveAttributes(ENABLED);
      s.expect(INVITE).toHaveAttributes(ENABLED);
    });
  });

  test("取り消し中は、取り消している招待だけに読み込み中の印を出し、ほかの招待の「取消」も止める", async () => {
    await scene((s) => {
      listed(s, [FIRST, SECOND]);
      const first = pendingRowOf(FIRST.email);
      const second = pendingRowOf(SECOND.email);
      s.click(Locator.inside(second, REVOKE))
        .expectExact(RevokeInvitation)
        .keepPending(RevokeInvitation);
      s.expect(Locator.inside(first, spinner)).toBeAbsent();
      s.expect(Locator.inside(second, spinner)).toExist();
      s.expect(Locator.inside(first, REVOKE)).toHaveAttribute(BLOCKED, "true");
      s.expect(Locator.inside(second, REVOKE)).toHaveAttribute(BLOCKED, "true");
      s.expect(INVITE).toHaveAttributes(ENABLED);
      s.resolve(
        RevokeInvitation,
        MemberInvitationsMessage.FailedRevokeInvitation({ failure: "Unauthorized" }),
      ).emitted(MemberInvitationsEvents.RequiredSignIn());
    });
  });

  test("事業所の切り替えの途中は、「招待する」と「取消」を押せない", async () => {
    await scene((s) => {
      listed(s, [FIRST]);
      s.expect(INVITE).toHaveAttribute(BLOCKED, "true");
      s.expect(REVOKE).toHaveAttribute(BLOCKED, "true");
      s.expect(EMAIL_INPUT).toHaveAttributes(ENABLED);
    }, true);
  });
});
