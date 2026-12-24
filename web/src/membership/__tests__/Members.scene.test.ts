import { describe, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import type { Role } from "@core/membership/policy";

import { CompanyMemberships } from "../../account/current-company";
import { PageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { ReadSignedInUserId } from "../../auth/read-signed-in-user-id";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { INVITE_REGION } from "../../shared/__tests__/invitations-answer";
import { ENABLED } from "../../shared/__tests__/enabled";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";
import {
  ChangeRole,
  LoadMembers,
  MembersMessage,
  MembersNoDeps,
  MembersReload,
} from "../pages/Members";
import {
  CANCEL_REMOVAL,
  CONFIRM_REMOVAL,
  currentAs,
  MATE_USER_ID,
  MEMBERS_HEADING,
  MEMBERS_REGION,
  memberOf,
  memberRowOf,
  membershipOf,
  OWNER_USER_ID,
  REMOVAL_DIALOG,
  REMOVE,
  REMOVE_MATE,
  removeButtonOf,
  roleSelectOf,
  runMembersPage,
} from "./members-play";

const OWNER = memberOf(OWNER_USER_ID, "オーナー", "OWNER");
const MATE = memberOf(MATE_USER_ID, "仲間", "MEMBER");

const OPENED = MembersReload.Opened();
const CHANGED_ROLE = MembersReload.ChangedRole({ label: MATE.label, role: "ADMIN" });

const FORBIDDEN_NOTICE = PageEvents.Notified({
  tone: "Error",
  text: "この役割変更を行う権限がありません。",
});

const openedScene = (companyMemberships: CompanyMemberships) =>
  Effect.map(HtmlScene.make(MembersNoDeps, { companyMemberships, search: {} }), (s) =>
    s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
  );

type MembersScene = Effect.Success<ReturnType<typeof openedScene>>;

const sceneAt = (companyMemberships: CompanyMemberships, body: (s: MembersScene) => void) =>
  runScoped(Effect.map(openedScene(companyMemberships), body));

const signedIn = (s: MembersScene) => s.resolve(ReadSignedInUserId, Option.some(SELF_USER_ID));

const loadedAs = (role: Role, mate = MATE) => ({
  members: [memberOf(SELF_USER_ID, "自分", role), OWNER, mate],
});

const listedScene = (role: Role, body: (s: MembersScene) => void) =>
  sceneAt(currentAs(role), (s) => {
    signedIn(s).resolve(
      LoadMembers,
      MembersMessage.SucceededLoadMembers({ reload: OPENED, ...loadedAs(role) }),
    );
    body(s);
  });

const STATUS = HtmlLocator.role("status");
const ALERT = HtmlLocator.role("alert");
const SPINNER = Locator.className("animate-spin");
const BLOCKED = "aria-disabled";

const mateSelect = roleSelectOf(MATE_USER_ID);

describe("メンバーの画面", () => {
  test("読み込み中は見出しと読み込み中の印を出し、一覧の section を出さない", async () => {
    await sceneAt(currentAs("ADMIN"), (s) => {
      signedIn(s)
        .expect(MEMBERS_HEADING)
        .toExist()
        .expect(STATUS)
        .toExist()
        .expect(MEMBERS_REGION)
        .toBeAbsent()
        .resolve(
          LoadMembers,
          MembersMessage.SucceededLoadMembers({ reload: OPENED, ...loadedAs("ADMIN") }),
        )
        .expect(STATUS)
        .toBeAbsent();
    });
  });

  test("ADMIN には、自分の行に (自分) を出し、OWNER と自分の行に操作を出さず、MEMBER の行に操作と招待の form を出す", async () => {
    await runMembersPage("ADMIN", ({ play }) =>
      Effect.gen(function* () {
        yield* play
          .expect(Locator.inside(memberRowOf(SELF_USER_ID), Locator.text("(自分)")))
          .toExist();
        yield* play.expect(mateSelect).toHaveValue("MEMBER");
        yield* play.expect(roleSelectOf(OWNER_USER_ID)).toBeAbsent();
        yield* play.expect(roleSelectOf(SELF_USER_ID)).toBeAbsent();
        yield* play.expect(REMOVE).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("option", { name: "オーナー" })).toBeAbsent();
        yield* play.expect(INVITE_REGION).toExist();
      }),
    );
  });

  test("MEMBER には、役割の select・削除・招待の form を出さない", async () => {
    await runMembersPage("MEMBER", ({ play }) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.text("(自分)")).toExist();
        yield* play.expect(HtmlLocator.role("combobox")).toBeAbsent();
        yield* play.expect(REMOVE).toBeAbsent();
        yield* play.expect(INVITE_REGION).toBeAbsent();
      }),
    );
  });

  test("利用者の id が分からない間は、どの行にも操作を出さない", async () => {
    await sceneAt(currentAs("OWNER"), (s) => {
      s.resolve(
        LoadMembers,
        MembersMessage.SucceededLoadMembers({ reload: OPENED, ...loadedAs("OWNER") }),
      )
        .expect(memberRowOf(MATE_USER_ID))
        .toExist()
        .expect(mateSelect)
        .toBeAbsent()
        .expect(REMOVE)
        .toBeAbsent();
      signedIn(s).expect(mateSelect).toExist();
    });
  });

  test("初回の取得が失敗すると、一覧の section に取得できなかった旨を出す", async () => {
    await sceneAt(currentAs("OWNER"), (s) => {
      signedIn(s)
        .resolve(
          LoadMembers,
          MembersMessage.FailedLoadMembers({ reload: OPENED, failure: "Unexpected" }),
        )
        .expect(Locator.inside(MEMBERS_REGION, ALERT))
        .toHaveText("メンバーの一覧を取得できませんでした。")
        .expect(HtmlLocator.role("listitem"))
        .toBeAbsent();
    });
  });

  test("役割を選ぶと変更を送って操作を止め、取り直しの後に新しい役割を出す", async () => {
    await listedScene("OWNER", (s) => {
      s.change(mateSelect, "ADMIN")
        .expect(mateSelect)
        .toHaveAttribute(BLOCKED, "true")
        .expect(removeButtonOf(MATE_USER_ID))
        .toHaveAttribute(BLOCKED, "true")
        .resolve(
          ChangeRole,
          MembersMessage.SucceededChangeRole({ label: MATE.label, role: "ADMIN" }),
        )
        .expect(mateSelect)
        .toHaveAttribute(BLOCKED, "true")
        .resolve(
          LoadMembers,
          MembersMessage.SucceededLoadMembers({
            reload: CHANGED_ROLE,
            ...loadedAs("OWNER", { ...MATE, role: "ADMIN" }),
          }),
        )
        .emitted(
          PageEvents.Notified({
            tone: "Success",
            text: "仲間 の役割を管理者に変更しました。",
          }),
        )
        .expect(mateSelect)
        .toHaveValue("ADMIN")
        .expect(mateSelect)
        .toHaveAttributes(ENABLED);
    });
  });

  test("役割の変更が拒まれると、行の select に元の役割を出して操作を戻す", async () => {
    await listedScene("OWNER", (s) => {
      s.change(mateSelect, "ADMIN")
        .resolve(ChangeRole, MembersMessage.FailedChangeRole({ failure: "Forbidden" }))
        .emitted(FORBIDDEN_NOTICE)
        .expect(mateSelect)
        .toHaveValue("MEMBER")
        .expect(mateSelect)
        .toHaveAttributes(ENABLED);
    });
  });

  test("現在の事業所が無いと、事業所が見つからない旨を出す", async () => {
    await sceneAt(CompanyMemberships.NoCompany(), (s) => {
      s.expect(Locator.text("事業所が見つかりません。")).toExist();
    });
  });
});

describe("現在の事業所が決まらない時のメンバーの画面", () => {
  test.each([
    {
      state: CompanyMemberships.Unavailable({ failure: "Unexpected" }),
      shown: "事業所の情報を取得できませんでした。",
    },
    {
      state: CompanyMemberships.Unavailable({ failure: "TimedOut" }),
      shown:
        "事業所の情報を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
    },
    {
      state: CompanyMemberships.Unselected({ memberships: [membershipOf("OWNER")] }),
      shown: "事業所を選択してください",
    },
    { state: CompanyMemberships.NoCompany(), shown: "事業所が見つかりません。" },
  ])("「$shown」だけを出し、見出しも招待の form も出さない", async ({ state, shown }) => {
    await runMembersPage(
      "OWNER",
      ({ play }) =>
        Effect.gen(function* () {
          yield* play.expect(Locator.text(shown)).toExist();
          yield* play.expect(MEMBERS_HEADING).toBeAbsent();
          yield* play.expect(MEMBERS_REGION).toBeAbsent();
          yield* play.expect(INVITE_REGION).toBeAbsent();
        }),
      state,
    );
  });
});

describe("メンバーの一覧の見た目", () => {
  test("見出しの下に説明を出し、操作できない行には役割の名前を文字で出す", async () => {
    await listedScene("ADMIN", (s) => {
      s.expect(Locator.text("事業所のメンバー一覧と招待"))
        .toExist()
        .expect(memberRowOf(SELF_USER_ID))
        .toHaveText(/管理者$/)
        .expect(memberRowOf(OWNER_USER_ID))
        .toHaveText(/オーナー$/);
    });
  });

  test("初回の取得が時間切れで終わると、時間切れと再読み込みの案内を添える", async () => {
    await sceneAt(currentAs("OWNER"), (s) => {
      signedIn(s)
        .resolve(
          LoadMembers,
          MembersMessage.FailedLoadMembers({ reload: OPENED, failure: "TimedOut" }),
        )
        .expect(ALERT)
        .toHaveText(
          "メンバーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
        );
    });
  });

  test("役割の変更の送信中は、その行にだけ処理中の印を出し、select は元の役割のままにする", async () => {
    await listedScene("OWNER", (s) => {
      s.expect(SPINNER)
        .toBeAbsent()
        .change(mateSelect, "ADMIN")
        .expect(SPINNER)
        .toHaveCount(1)
        .expect(Locator.inside(memberRowOf(MATE_USER_ID), SPINNER))
        .toExist()
        .expect(mateSelect)
        .toHaveValue("MEMBER")
        .resolve(ChangeRole, MembersMessage.FailedChangeRole({ failure: "Forbidden" }))
        .emitted(FORBIDDEN_NOTICE)
        .expect(SPINNER)
        .toBeAbsent();
    });
  });
});

describe("メンバーの削除の確認の画面", () => {
  test("外す人の名前と、アカウントごと消える場合があることを書く", async () => {
    await runMembersPage("OWNER", ({ play }) =>
      Effect.gen(function* () {
        yield* play.click(removeButtonOf(MATE_USER_ID));
        yield* play.expect(REMOVAL_DIALOG).toExist();
        yield* play
          .expect(
            Locator.text(
              "仲間 をこの事業所から削除します。このメンバーが他の事業所に所属していない場合、アカウントごと削除されます。",
            ),
          )
          .toExist();
        yield* play.expect(CANCEL_REMOVAL).toHaveAttributes(ENABLED);
        yield* play.expect(CONFIRM_REMOVAL).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("削除の送信中は、2 つのボタンを止め、外す人の行に処理中の印を出す", async () => {
    await runMembersPage("OWNER", ({ play, api }) =>
      Effect.gen(function* () {
        api.hold(REMOVE_MATE);
        yield* play.click(removeButtonOf(MATE_USER_ID));
        yield* play.click(CONFIRM_REMOVAL);
        yield* arrived;
        yield* play.expect(CANCEL_REMOVAL).toHaveAttribute(BLOCKED, "true");
        yield* play.expect(CONFIRM_REMOVAL).toHaveAttribute(BLOCKED, "true");
        yield* play.expect(Locator.inside(memberRowOf(MATE_USER_ID), SPINNER)).toExist();
        yield* play.expect(mateSelect).toHaveAttribute(BLOCKED, "true");
      }),
    );
  });
});
