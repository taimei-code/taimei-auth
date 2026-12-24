import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { Story } from "effect/ui/testing";

import type { Role } from "@core/membership/policy";

import { CompanyMemberships } from "../../account/current-company";
import { PageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { ReadSignedInUserId } from "../../auth/read-signed-in-user-id";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { ENABLED } from "../../shared/__tests__/enabled";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { removedMember, SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";
import {
  ChangeRole,
  LoadMembers,
  MembersMessage,
  MembersNoDeps,
  MembersReload,
  RemoveMember,
} from "../pages/Members";
import {
  CANCEL_REMOVAL,
  CLOSE_REMOVAL,
  CONFIRM_REMOVAL,
  currentAs,
  LIST_INVITATIONS,
  LIST_MEMBERS,
  MATE_USER_ID,
  MEMBERS_REGION,
  memberRowOf,
  membershipOf,
  memberOf,
  membersAnswer,
  REMOVAL_DIALOG,
  REMOVE_MATE,
  removeButtonOf,
  runMembersPage,
  sendToMembers,
} from "./members-play";

const { companyId } = membershipOf("OWNER");

const ME = memberOf(SELF_USER_ID, "自分", "OWNER");
const MATE = memberOf(MATE_USER_ID, "仲間", "MEMBER");

const TIMED_OUT =
  "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。";

type MemberChangeFailure = Parameters<typeof MembersMessage.FailedChangeRole>[0]["failure"];
type LoadedMembers = Parameters<typeof MembersMessage.SucceededLoadMembers>[0]["members"];
type LoadFailure = Parameters<typeof MembersMessage.FailedLoadMembers>[0]["failure"];

const OPENED = MembersReload.Opened();
const CHANGED_ROLE = MembersReload.ChangedRole({ label: MATE.label, role: "ADMIN" });
const removed = (isAccountDeleted: boolean) => MembersReload.Removed({ isAccountDeleted });

const ROLE_CHANGE_TARGET_GONE = MembersReload.RoleChangeTargetGone({ userId: MATE_USER_ID });
const REMOVAL_TARGET_GONE = MembersReload.RemovalTargetGone();

const loadOf = (reload: typeof MembersReload.Type) => LoadMembers.make({ companyId, reload });
const succeededLoad = (reload: typeof MembersReload.Type, members: LoadedMembers = [ME, MATE]) =>
  MembersMessage.SucceededLoadMembers({ reload, members });
const failedLoad = (reload: typeof MembersReload.Type, failure: LoadFailure) =>
  MembersMessage.FailedLoadMembers({ reload, failure });

const selected = (value: Role) => MembersMessage.SelectedRole({ member: MATE, value });
const succeededChange = MembersMessage.SucceededChangeRole({ label: MATE.label, role: "ADMIN" });
const failedChange = (failure: MemberChangeFailure) => MembersMessage.FailedChangeRole({ failure });
const clickedRemove = MembersMessage.ClickedRemove({ member: MATE });
const clickedConfirm = MembersMessage.ClickedConfirmRemoval();
const requestedClose = MembersMessage.RequestedCloseConfirmation();
const settledClose = MembersMessage.SettledConfirmationClose();
const succeededRemoval = (isAccountDeleted = false) =>
  MembersMessage.SucceededRemoveMember({ isAccountDeleted });
const failedRemoval = (failure: MemberChangeFailure) =>
  MembersMessage.FailedRemoveMember({ failure });

const notified = (tone: "Success" | "Error", text: string) => PageEvents.Notified({ tone, text });
const REQUIRED_SIGN_IN = PageEvents.RequiredSignIn();
const ROLE_CHANGED = notified("Success", "仲間 の役割を管理者に変更しました。");
const REMOVED = notified("Success", "メンバーを削除しました。");

const MEMBER_GONE = notified("Error", "このメンバーは既に事業所から外れています。");
const MEMBER_GONE_BUT_STALE = notified(
  "Error",
  "このメンバーは既に事業所から外れていますが、表示の更新に失敗しました。ページを再読み込みしてください。",
);

const COMPANY_IDLE = { isCompanyChanging: false, isPageOperating: false };

const openedStory = (companyMemberships: CompanyMemberships) =>
  Effect.map(Story.make(MembersNoDeps, { companyMemberships, search: {} }), (s) =>
    s.shared(PageOperations, COMPANY_IDLE),
  );

type MembersStory = Effect.Success<ReturnType<typeof openedStory>>;

const story = (
  body: (s: MembersStory) => void,
  companyMemberships: CompanyMemberships = currentAs("OWNER"),
) => runScoped(Effect.map(openedStory(companyMemberships), body));

const signedIn = (s: MembersStory) => s.resolve(ReadSignedInUserId, Option.some(SELF_USER_ID));

const listed = (s: MembersStory) => signedIn(s).resolve(LoadMembers, succeededLoad(OPENED));

const changing = (s: MembersStory) => listed(s).send(selected("ADMIN"));

const changedRole = (s: MembersStory) => changing(s).resolve(ChangeRole, succeededChange);

const confirming = (s: MembersStory) => listed(s).send(clickedRemove);

const removing = (s: MembersStory) => confirming(s).send(clickedConfirm);

const removedMate = (s: MembersStory, isAccountDeleted = false) =>
  removing(s).resolve(RemoveMember, succeededRemoval(isAccountDeleted));

describe("メンバーの画面を開く", () => {
  test("OWNER で開くと、利用者の id と一覧と招待中の一覧を読む", async () => {
    await story((s) => {
      s.expectExact(ReadSignedInUserId, loadOf(OPENED));
      listed(s);
      expect(s.model.maybeSelfUserId).toEqual(Option.some(SELF_USER_ID));
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME, MATE] });
    });
    await runMembersPage("OWNER", ({ api }) =>
      Effect.sync(() => expect(api.countOf(LIST_INVITATIONS)).toBe(1)),
    );
  });

  test("MEMBER で開くと、招待中の一覧を読まない", async () => {
    await runMembersPage("MEMBER", ({ api }) =>
      Effect.sync(() => {
        expect(api.countOf(LIST_MEMBERS)).toBe(1);
        expect(api.countOf(LIST_INVITATIONS)).toBe(0);
      }),
    );
  });

  test("現在の事業所が無いと、何も読まない", async () => {
    for (const state of [
      CompanyMemberships.NoCompany(),
      CompanyMemberships.Unselected({ memberships: [membershipOf("OWNER")] }),
      CompanyMemberships.Unavailable({ failure: "Unexpected" }),
    ]) {
      await story((s) => {
        s.expectExact();
      }, state);
    }
  });

  test("初回の取得が失敗すると一覧を失敗にし、通知は出さない", async () => {
    await story((s) => {
      signedIn(s).resolve(LoadMembers, failedLoad(OPENED, "Unexpected"));
      expect(s.model.list).toEqual({ _tag: "Failed", failure: "Unexpected" });
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("一覧の取得が Unauthorized を受けると、ログイン画面への移動を頼む", async () => {
    await story((s) => {
      signedIn(s)
        .resolve(LoadMembers, failedLoad(OPENED, "Unauthorized"))
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test("利用者の id の読み取りで通信が失敗すると、id が分からないままにする", async () => {
    expect(
      await runScoped(
        answeringFetchWith(() => Promise.reject(new TypeError("network down"))).pipe(
          Effect.andThen(
            ReadSignedInUserId.make().effect.pipe(Effect.provide(ReadSignedInUserId.layer)),
          ),
        ),
      ),
    ).toEqual(Option.none());
  });

  test("前の訪問の古い一覧の結果は、今の画面を変えない", async () => {
    await runMembersPage("OWNER", ({ play, api, reopen }) =>
      Effect.gen(function* () {
        const held = api.hold(LIST_MEMBERS);
        for (const requested of [1, 2]) {
          yield* reopen;
          yield* play.expect(MEMBERS_REGION).toBeAbsent();
          yield* arrived;
          expect(held.length).toBe(requested);
        }
        held[1]?.(membersAnswer("OWNER", "ADMIN"));
        yield* arrived;
        held[0]?.(Response.json({ members: [] }));
        yield* arrived;
        yield* play.expect(memberRowOf(MATE_USER_ID)).toExist();
      }),
    );
  });
});

describe("役割の変更", () => {
  test("役割の select の二重の変更では、変更を 1 回だけ送る", async () => {
    await story((s) => {
      changing(s)
        .expectExact(ChangeRole.make({ companyId, member: MATE, role: "ADMIN" }))
        .keepPending(ChangeRole)
        .send(selected("OWNER"))
        .expectExact(ChangeRole)
        .resolve(ChangeRole, failedChange("Unexpected"))
        .emitted(notified("Error", "役割の変更に失敗しました。"));
    });
  });

  test("割り当てられない役割は送らない", async () => {
    await story((s) => {
      listed(s).send(selected("OWNER")).expectExact();
      s.send(MembersMessage.SelectedRole({ member: MATE, value: "UNKNOWN" })).expectExact();
      expect(s.model.roleChange._tag).toBe("Idle");
    }, currentAs("ADMIN"));
  });

  test("変更の成功の後は一覧を取り直し、取り直しが終わるまで通知せず処理中のまま", async () => {
    await story((s) => {
      changedRole(s).expectExact(loadOf(CHANGED_ROLE)).keepPending(LoadMembers);
      expect(s.current.emitted).toEqual([]);
      expect(s.model.roleChange).toEqual({ _tag: "Changing", userId: MATE.userId });
      s.resolve(LoadMembers, succeededLoad(CHANGED_ROLE)).emitted(ROLE_CHANGED);
    });
  });

  test("取り直しが終わると、新しい行と成功の文言を出す", async () => {
    await story((s) => {
      const promoted = [ME, { ...MATE, role: "ADMIN" as const }];
      changedRole(s)
        .resolve(LoadMembers, succeededLoad(CHANGED_ROLE, promoted))
        .emitted(ROLE_CHANGED);
      expect(s.model.list).toEqual({ _tag: "Loaded", members: promoted });
      expect(s.model.roleChange._tag).toBe("Idle");
    });
  });

  test("取り直しが失敗すると、古い行を残し、表示の更新の失敗を通知する", async () => {
    await story((s) => {
      changedRole(s)
        .resolve(LoadMembers, failedLoad(CHANGED_ROLE, "Unexpected"))
        .emitted(
          notified(
            "Error",
            "役割を変更しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
          ),
        );
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME, MATE] });
      expect(s.model.roleChange._tag).toBe("Idle");
    });
  });

  test.each([
    ["LastOwner", "最後のオーナーを降格することはできません。"],
    ["Forbidden", "この役割変更を行う権限がありません。"],
    ["Unexpected", "役割の変更に失敗しました。"],
  ] as const)("変更の %s の失敗はその失敗の文言を通知する", async (failure, text) => {
    await story((s) => {
      changing(s).resolve(ChangeRole, failedChange(failure)).emitted(notified("Error", text));
      expect(s.model.roleChange._tag).toBe("Idle");
    });
  });

  test("変えようとした人が既に外れていたら、一覧を取り直すまで処理中のままにし、行が消えた後に外れていることを伝えて focus を見出しへ移す", async () => {
    await story((s) => {
      changing(s)
        .resolve(ChangeRole, failedChange("NotFound"))
        .expectExact(loadOf(ROLE_CHANGE_TARGET_GONE))
        .keepPending(LoadMembers)
        .send(selected("ADMIN"))
        .send(clickedRemove)
        .expectExact(LoadMembers);
      expect(s.current.emitted).toEqual([]);
      expect(s.model.roleChange._tag).toBe("Changing");
      expect(s.model.confirmation._tag).toBe("Closed");
      s.resolve(LoadMembers, succeededLoad(ROLE_CHANGE_TARGET_GONE, [ME]))
        .emitted(MEMBER_GONE)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME] });
      expect(s.model.roleChange._tag).toBe("Idle");
    });
  });

  test("既に外れていた人の一覧の取り直しが失敗したら、古い行を残し、focus を動かさない", async () => {
    await story((s) => {
      changing(s)
        .resolve(ChangeRole, failedChange("NotFound"))
        .resolve(LoadMembers, failedLoad(ROLE_CHANGE_TARGET_GONE, "Unexpected"))
        .emitted(MEMBER_GONE_BUT_STALE)
        .expectExact();
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME, MATE] });
      expect(s.model.roleChange._tag).toBe("Idle");
    });
  });

  test("変更が Unauthorized を受けると、文言を出さずログイン画面への移動を頼む", async () => {
    await story((s) => {
      changing(s).resolve(ChangeRole, failedChange("Unauthorized")).emitted(REQUIRED_SIGN_IN);
    });
  });

  test("送信中でない時に届いた変更の結果は、状態を変えず、何も頼まない", async () => {
    await story((s) => {
      listed(s);
      const idle = s.model;
      s.send(succeededChange)
        .send(failedChange("Forbidden"))
        .send(failedChange("Unauthorized"))
        .expectExact();
      expect(s.model).toEqual(idle);
      expect(s.current.emitted).toEqual([]);
    });
  });
});

describe("メンバーの削除", () => {
  test("削除の確定の二重の click では、削除を 1 回だけ送る", async () => {
    await story((s) => {
      removing(s)
        .expectExact(RemoveMember.make({ companyId, userId: MATE.userId }))
        .keepPending(RemoveMember)
        .send(clickedConfirm)
        .expectExact(RemoveMember)
        .resolve(RemoveMember, failedRemoval("Forbidden"))
        .emitted(notified("Error", "メンバーの削除に失敗しました。"));
    });
  });

  test("削除の処理中は、dialog を閉じる操作を受けない", async () => {
    await story((s) => {
      removing(s).keepPending(RemoveMember);
      const sending = s.model;
      s.send(requestedClose).send(settledClose);
      expect(s.model).toEqual(sending);
      s.resolve(RemoveMember, failedRemoval("Unauthorized")).emitted(REQUIRED_SIGN_IN);
    });
  });

  test("削除の成功の後は取り直し、取り直しが終わると dialog を閉じて成功の文言を出す", async () => {
    await story((s) => {
      removedMate(s)
        .expectExact(loadOf(removed(false)))
        .keepPending(LoadMembers);
      expect(s.current.emitted).toEqual([]);
      expect(s.model.confirmation._tag).toBe("Submitting");
      s.resolve(LoadMembers, succeededLoad(removed(false), [ME])).emitted(REMOVED);
      expect(s.model.confirmation._tag).toBe("Closing");
      s.send(clickedConfirm).expectExact();
      s.send(settledClose)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.confirmation._tag).toBe("Closed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("ほかに所属の無い人を外した時は、アカウントも削除された旨を足す", async () => {
    await story((s) => {
      removedMate(s, true)
        .resolve(LoadMembers, succeededLoad(removed(true), [ME]))
        .emitted(
          notified(
            "Success",
            "メンバーを削除しました。他に所属が無いためアカウントも削除されました。",
          ),
        );
    });
  });

  test("削除の成功の後の取り直しが失敗しても、dialog を閉じて表示の更新の失敗を通知する", async () => {
    await story((s) => {
      removedMate(s, true)
        .resolve(LoadMembers, failedLoad(removed(true), "Unexpected"))
        .emitted(
          notified(
            "Error",
            "メンバーとアカウントを削除しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
          ),
        );
      expect(s.model.confirmation._tag).toBe("Closing");
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME, MATE] });
    });
  });

  test.each([
    ["LastOwner", "最後のオーナーは削除できません。"],
    ["Forbidden", "メンバーの削除に失敗しました。"],
    ["Unexpected", "メンバーの削除に失敗しました。"],
  ] as const)("削除の %s の失敗は dialog を閉じてその失敗の文言を通知する", async (failure, text) => {
    await story((s) => {
      removing(s).resolve(RemoveMember, failedRemoval(failure)).emitted(notified("Error", text));
      expect(s.model.confirmation._tag).toBe("Closing");
      s.send(settledClose).expectExact();
      expect(s.model.confirmation._tag).toBe("Closed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("外そうとした人が既に外れていたら、一覧を取り直してから dialog を閉じ、外れていることを伝えて focus を見出しへ移す", async () => {
    await story((s) => {
      removing(s)
        .resolve(RemoveMember, failedRemoval("NotFound"))
        .expectExact(loadOf(REMOVAL_TARGET_GONE))
        .keepPending(LoadMembers);
      expect(s.current.emitted).toEqual([]);
      expect(s.model.confirmation._tag).toBe("Submitting");
      s.resolve(LoadMembers, succeededLoad(REMOVAL_TARGET_GONE, [ME])).emitted(MEMBER_GONE);
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME] });
      s.send(settledClose)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.confirmation._tag).toBe("Closed");
    });
  });

  test("外そうとした人が既に外れていて、一覧の取り直しも失敗したら、古い行を残して表示の更新の失敗を伝える", async () => {
    await story((s) => {
      removing(s)
        .resolve(RemoveMember, failedRemoval("NotFound"))
        .resolve(LoadMembers, failedLoad(REMOVAL_TARGET_GONE, "Unexpected"))
        .emitted(MEMBER_GONE_BUT_STALE);
      expect(s.model.confirmation._tag).toBe("Closing");
      expect(s.model.list).toEqual({ _tag: "Loaded", members: [ME, MATE] });
    });
  });

  test("古い訪問の削除の結果は、今の画面を変えない", async () => {
    await runMembersPage("OWNER", ({ play, api, reopen }) =>
      Effect.gen(function* () {
        const held = api.hold(REMOVE_MATE);
        yield* play.click(removeButtonOf(MATE_USER_ID));
        yield* play.click(CONFIRM_REMOVAL);
        yield* arrived;
        yield* reopen;
        yield* play.expect(REMOVAL_DIALOG).toBeAbsent();
        yield* arrived;
        yield* play.click(removeButtonOf(MATE_USER_ID));
        yield* play.click(CONFIRM_REMOVAL);
        yield* arrived;
        const listsBefore = api.countOf(LIST_MEMBERS);
        held[0]?.(removedMember());
        yield* arrived;
        yield* play.expect(CONFIRM_REMOVAL).toHaveAttribute("aria-disabled", "true");
        expect(api.countOf(LIST_MEMBERS)).toBe(listsBefore);
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("役割の変更の処理中は、削除の dialog を開かない", async () => {
    await story((s) => {
      changing(s).keepPending(ChangeRole).send(clickedRemove);
      expect(s.model.confirmation._tag).toBe("Closed");
      s.resolve(ChangeRole, failedChange("Unauthorized")).emitted(REQUIRED_SIGN_IN);
    });
  });

  test("送信中でない時に届いた削除の結果は、状態を変えず、何も頼まない", async () => {
    await story((s) => {
      confirming(s);
      const asking = s.model;
      s.send(succeededRemoval())
        .send(failedRemoval("Forbidden"))
        .send(failedRemoval("Unauthorized"))
        .expectExact();
      expect(s.model).toEqual(asking);
      expect(s.current.emitted).toEqual([]);
    });
  });
});

describe("メンバーの削除の確認の dialog を取り消した後", () => {
  test.each([
    ["キャンセルの操作", CANCEL_REMOVAL],
    ["閉じる要求 (Esc と閉じるボタン)", CLOSE_REMOVAL],
  ] as const)("%s の後、閉じる animation の間に確定を送っても、削除を送らず状態を変えない", async (_name, close) => {
    await runMembersPage("OWNER", ({ play, api }) =>
      Effect.gen(function* () {
        yield* play.click(removeButtonOf(MATE_USER_ID));
        yield* play.expect(REMOVAL_DIALOG).toExist();
        yield* play.click(close);
        yield* play.expect(REMOVAL_DIALOG).toBeAbsent();
        yield* sendToMembers(play.root, clickedConfirm);
        yield* arrived;
        yield* play.expect(REMOVAL_DIALOG).toBeAbsent();
        yield* play.expect(removeButtonOf(MATE_USER_ID)).toHaveAttributes(ENABLED);
        expect(api.countOf(REMOVE_MATE)).toBe(0);
      }),
    );
  });

  test("削除の失敗で閉じる animation の間は、取消と開き直しを受けず、閉じ切ると開き直せる", async () => {
    await story((s) => {
      removing(s)
        .resolve(RemoveMember, failedRemoval("Forbidden"))
        .emitted(notified("Error", "メンバーの削除に失敗しました。"));
      const closing = s.model;
      s.send(requestedClose).send(clickedRemove);
      expect(s.model).toEqual(closing);
      s.send(settledClose).send(clickedRemove);
      expect(s.model.confirmation._tag).toBe("Confirming");
    });
  });
});

describe("メンバーの操作の時間切れと session 切れ", () => {
  test("役割の変更と削除が時間切れで失敗すると、済んだか確かめられなかった旨を通知する", async () => {
    await story((s) => {
      changing(s)
        .resolve(ChangeRole, failedChange("TimedOut"))
        .emitted(notified("Error", TIMED_OUT))
        .send(clickedRemove)
        .send(clickedConfirm)
        .resolve(RemoveMember, failedRemoval("TimedOut"))
        .emitted(notified("Error", TIMED_OUT));
    });
  });

  test("役割の変更の後の取り直しが時間切れで終わると、表示の更新が時間切れになった旨を通知する", async () => {
    await story((s) => {
      changedRole(s)
        .resolve(LoadMembers, failedLoad(CHANGED_ROLE, "TimedOut"))
        .emitted(
          notified(
            "Error",
            "役割を変更しましたが、表示の更新が時間切れになりました。ページを再読み込みしてください。",
          ),
        );
    });
  });

  test("削除と、削除の後の取り直しが Unauthorized を受けると、文言を出さずログイン画面への移動を頼む", async () => {
    await story((s) => {
      removing(s).resolve(RemoveMember, failedRemoval("Unauthorized")).emitted(REQUIRED_SIGN_IN);
      expect(s.model.confirmation._tag).toBe("Submitting");
    });
    await story((s) => {
      removedMate(s)
        .resolve(LoadMembers, failedLoad(removed(false), "Unauthorized"))
        .emitted(REQUIRED_SIGN_IN);
    });
  });
});

describe("一覧の行の操作の選び方", () => {
  test("今と同じ役割を選んでも、変更を送らない", async () => {
    await story((s) => {
      listed(s).send(selected("MEMBER")).expectExact();
    });
  });

  test("削除の処理中は、役割の変更を送らない", async () => {
    await story((s) => {
      removing(s)
        .keepPending(RemoveMember)
        .send(selected("ADMIN"))
        .expectExact(RemoveMember)
        .resolve(RemoveMember, failedRemoval("Unauthorized"))
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test("事業所の切り替えか読み直しの途中は、役割の変更と削除の確定を送らず状態を変えず、済むと送れる", async () => {
    await story((s) => {
      confirming(s).shared(PageOperations, { isCompanyChanging: true, isPageOperating: false });
      const before = s.model;
      s.send(selected("ADMIN")).send(clickedConfirm).expectExact();
      expect(s.model).toEqual(before);
      s.shared(PageOperations, COMPANY_IDLE)
        .send(clickedConfirm)
        .expectExact(RemoveMember)
        .resolve(RemoveMember, failedRemoval("Unauthorized"))
        .emitted(REQUIRED_SIGN_IN);
    });
  });
});

describe("招待の部品からの知らせ", () => {
  test("招待の通知と session 切れを、そのまま application に頼む", async () => {
    await story((s) => {
      listed(s)
        .send(MembersMessage.NotifiedInvitations({ tone: "Success", text: "招待を送信しました。" }))
        .emitted(notified("Success", "招待を送信しました。"))
        .send(MembersMessage.RequiredSignInInvitations())
        .emitted(REQUIRED_SIGN_IN);
    });
  });
});
