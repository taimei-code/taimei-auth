import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { InvitableEmail } from "@core/invitation/invitation-contract";

import { PageOperations } from "../../account/page-operations";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, runHoldingSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import {
  createdOnWire,
  invitationOnWire,
  invitationsAnswer,
  invitationsPathOf,
} from "../../shared/__tests__/invitations-answer";
import { recordingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import {
  CreateInvitation,
  expiresAtTextOf,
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
  openInvitationsHost,
  REVOKE,
} from "./member-invitations-play";

const PENDING = {
  id: "invitation-1",
  email: "invitee@example.com",
  role: "MEMBER",
  expiresAtText: "2026/11/10 9:00:00",
} as const;

const TIMED_OUT =
  "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。";

const { companyId } = INVITATIONS_PROPS;

const SENT = Reload.Sent({ reused: false });
const REVOKED = Reload.Revoked();

const loadOf = (listNumber: number, reload: typeof Reload.Type) =>
  LoadInvitations.make({ companyId, listNumber, reload });

const succeededLoad = (
  listNumber: number,
  reload: typeof Reload.Type,
  invitations: ReadonlyArray<typeof PENDING> = [PENDING],
) => MemberInvitationsMessage.SucceededLoadInvitations({ listNumber, reload, invitations });

const failedLoad = (
  listNumber: number,
  reload: typeof Reload.Type,
  failure: "Unexpected" | "Unauthorized",
) => MemberInvitationsMessage.FailedLoadInvitations({ listNumber, reload, failure });

const updatedEmail = (value: string) => MemberInvitationsMessage.UpdatedEmail({ value });
const submitted = MemberInvitationsMessage.SubmittedInvitation();
const clickedRevoke = MemberInvitationsMessage.ClickedRevoke({ invitationId: PENDING.id });
const succeededCreate = (reused = false) =>
  MemberInvitationsMessage.SucceededCreateInvitation({ reused });
const succeededRevoke = MemberInvitationsMessage.SucceededRevokeInvitation();
const targetGone = MemberInvitationsMessage.FailedRevokeInvitation({
  failure: "NotFoundOrNotPending",
});
const REVOKE_TARGET_GONE = Reload.RevokeTargetGone();

const notified = (tone: "Success" | "Error", text: string) =>
  MemberInvitationsEvents.Notified({ tone, text });
const REQUIRED_SIGN_IN = MemberInvitationsEvents.RequiredSignIn();

const COMPANY_IDLE = { isCompanyChanging: false, isPageOperating: false };

const invitationsStory = Effect.map(Story.make(MemberInvitationsNoDeps, INVITATIONS_PROPS), (s) =>
  s.shared(PageOperations, COMPANY_IDLE),
);

type InvitationsStory = Effect.Success<typeof invitationsStory>;

const story = (body: (s: InvitationsStory) => void) =>
  runScoped(Effect.map(invitationsStory, body));

const loaded = (s: InvitationsStory) =>
  s.resolve(LoadInvitations, succeededLoad(0, Reload.Opened()));

const typed = (s: InvitationsStory, email: string) => loaded(s).send(updatedEmail(email));

const sending = (s: InvitationsStory) =>
  typed(s, " new@example.com ").send(submitted).expectExact(CreateInvitation);

const revoking = (s: InvitationsStory) =>
  loaded(s).send(clickedRevoke).expectExact(RevokeInvitation);

const PENDING_PATH = invitationsPathOf(companyId);

describe("招待中の一覧", () => {
  test("開くと招待中の一覧を読む", async () => {
    await story((s) => {
      s.expectExact(loadOf(0, Reload.Opened()));
      loaded(s);
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [PENDING] });
    });
  });

  test("初回の取得の失敗は一覧を失敗にし、通知しない", async () => {
    await story((s) => {
      s.resolve(LoadInvitations, failedLoad(0, Reload.Opened(), "Unexpected"));
      expect(s.model.pending._tag).toBe("Failed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("取得が Unauthorized を受けると、ログイン画面への移動を頼む", async () => {
    await story((s) => {
      s.resolve(LoadInvitations, failedLoad(0, Reload.Opened(), "Unauthorized")).emitted(
        REQUIRED_SIGN_IN,
      );
    });
  });
});

describe("招待の期限の表示", () => {
  test("期限が日時として読めない招待は、表示の文字列を作らない", () => {
    expect(expiresAtTextOf("not-a-date")).toEqual(Option.none());
    expect(Option.isSome(expiresAtTextOf("2026-11-10T00:00:00.000Z"))).toBe(true);
  });

  test("期限が日時として読めない招待が 1 つでもあれば、一覧の取得の失敗にする", async () => {
    const { layer } = recordingSpaHttpClient(() =>
      invitationsAnswer(invitationOnWire("invitation-1", PENDING.email), {
        ...invitationOnWire("invitation-2", "broken@example.com"),
        expires_at: "not-a-date",
      }),
    );
    await runOnTestHost(
      Effect.gen(function* () {
        const { play } = yield* openInvitationsHost(layer);
        yield* arrived;
        yield* play
          .expect(HtmlLocator.role("alert"))
          .toHaveText("招待中の一覧を取得できませんでした。");
        yield* play.expect(Locator.text(PENDING.email)).toBeAbsent();
      }),
    );
  });
});

describe("招待の送信", () => {
  test("送信は前後の空白を除いたメールと既定の役割と URL の search を送り、二重の submit では 1 回だけ送る", async () => {
    await story((s) => {
      typed(s, " new@example.com ")
        .send(submitted)
        .expectExact(
          CreateInvitation.make({
            companyId,
            email: InvitableEmail.make("new@example.com"),
            role: "MEMBER",
            redirectSearch: INVITATIONS_PROPS.redirectSearch,
          }),
        )
        .keepPending(CreateInvitation)
        .send(submitted)
        .expectExact(CreateInvitation)
        .resolve(
          CreateInvitation,
          MemberInvitationsMessage.FailedCreateInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test("前後の空白と大文字を含むメールアドレスは、空白だけを除いて送る", async () => {
    await story((s) => {
      typed(s, " New.Member@Example.COM ").send(submitted).keepPending(CreateInvitation);
      expect(s.model.sending._tag).toBe("Submitting");
      s.expectExact(
        CreateInvitation.make({
          companyId,
          email: InvitableEmail.make("New.Member@Example.COM"),
          role: "MEMBER",
          redirectSearch: INVITATIONS_PROPS.redirectSearch,
        }),
      )
        .resolve(
          CreateInvitation,
          MemberInvitationsMessage.FailedCreateInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test("メールが空白だけなら送らず、メールアドレスの欄に誤りを示して focus する", async () => {
    await story((s) => {
      typed(s, "   ")
        .send(submitted)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.showsRequiredErrors).toBe(true);
    });
  });

  test("メールが空白だけのまま送ると、focus がメールアドレスの欄に移る", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play } = yield* openInvitationsHost(api.layer);
        yield* play.click(INVITE);
        yield* play.expect(EMAIL_INPUT).toBeFocused();
      }),
    );
  });

  test("割り当てられない役割は選べない", async () => {
    await story((s) => {
      loaded(s).send(MemberInvitationsMessage.SelectedRole({ value: "OWNER" }));
      expect(s.model.roleDraft).toBe("MEMBER");
      s.send(MemberInvitationsMessage.SelectedRole({ value: "ADMIN" }));
      expect(s.model.roleDraft).toBe("ADMIN");
    });
  });

  test("送信中に届いた入力は捨て、送ったメールアドレスを残す", async () => {
    await story((s) => {
      sending(s).keepPending(CreateInvitation).send(updatedEmail("later@example.com"));
      expect(s.model.emailDraft).toBe(" new@example.com ");
      s.resolve(
        CreateInvitation,
        MemberInvitationsMessage.FailedCreateInvitation({ failure: "Unauthorized" }),
      ).emitted(REQUIRED_SIGN_IN);
    });
  });

  test("送信が Unauthorized を受けると、送信中のままログイン画面への移動を頼む", async () => {
    await story((s) => {
      sending(s)
        .resolve(
          CreateInvitation,
          MemberInvitationsMessage.FailedCreateInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
      expect(s.model.sending._tag).toBe("Submitting");
    });
  });

  test("送信の成功でメールを空にして一覧を取り直し、取り直しが終わるまで送信中のまま通知しない", async () => {
    await story((s) => {
      sending(s)
        .resolve(CreateInvitation, succeededCreate())
        .expectExact(loadOf(1, SENT))
        .keepPending(LoadInvitations);
      expect(s.model.emailDraft).toBe("");
      expect(s.model.sending._tag).toBe("Submitting");
      expect(s.current.emitted).toEqual([]);
      s.resolve(LoadInvitations, succeededLoad(1, SENT)).emitted(
        notified("Success", "招待を送信しました。"),
      );
      expect(s.model.sending._tag).toBe("Idle");
    });
  });

  test("再利用された招待の後は、再送の文言を出す", async () => {
    await story((s) => {
      const RESENT = Reload.Sent({ reused: true });
      sending(s)
        .resolve(CreateInvitation, succeededCreate(true))
        .expectExact(loadOf(1, RESENT))
        .resolve(LoadInvitations, succeededLoad(1, RESENT))
        .emitted(notified("Success", "既存の招待を再送しました。"));
      expect(s.model.sending._tag).toBe("Idle");
    });
  });

  test.each([
    ["RateLimited", "招待の送信回数が上限に達しました。時間をおいて再試行してください。"],
    ["Forbidden", "招待する権限がありません。"],
    ["Unexpected", "招待の送信に失敗しました。"],
    ["TimedOut", TIMED_OUT],
  ] as const)("送信の %s の失敗はその失敗の文言を通知する", async (failure, text) => {
    await story((s) => {
      sending(s)
        .resolve(CreateInvitation, MemberInvitationsMessage.FailedCreateInvitation({ failure }))
        .emitted(notified("Error", text));
      expect(s.model.sending._tag).toBe("Idle");
    });
  });

  test("事業所の切り替えの途中は招待を送らず状態を変えず、誤りのある入力だけは示し、切り替えが済むと送れる", async () => {
    await story((s) => {
      typed(s, "new@example.com").shared(PageOperations, {
        ...COMPANY_IDLE,
        isCompanyChanging: true,
      });
      const before = s.model;
      s.send(submitted).expectExact();
      expect(s.model).toEqual(before);
      s.send(updatedEmail("new"))
        .send(submitted)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true })
        .send(updatedEmail("new@example.com"));
      expect(s.model.showsRequiredErrors).toBe(true);
      s.shared(PageOperations, COMPANY_IDLE)
        .send(submitted)
        .expectExact(CreateInvitation)
        .resolve(
          CreateInvitation,
          MemberInvitationsMessage.FailedCreateInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
    });
  });
});

describe("招待の取り消し", () => {
  test("取り消しの成功で一覧を取り直し、取り直せたら取り消した旨を通知する", async () => {
    await story((s) => {
      revoking(s)
        .resolve(RevokeInvitation, succeededRevoke)
        .expectExact(loadOf(1, REVOKED))
        .keepPending(LoadInvitations);
      expect(s.model.revoking._tag).toBe("Revoking");
      expect(s.current.emitted).toEqual([]);
      s.resolve(LoadInvitations, succeededLoad(1, REVOKED, [])).emitted(
        notified("Success", "招待を取り消しました。"),
      );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [] });
      expect(s.model.revoking._tag).toBe("Idle");
    });
  });

  test("取り消しが Unauthorized を受けると、取り消し中のままログイン画面への移動を頼む", async () => {
    await story((s) => {
      revoking(s)
        .resolve(
          RevokeInvitation,
          MemberInvitationsMessage.FailedRevokeInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
      expect(s.model.revoking._tag).toBe("Revoking");
    });
  });

  test("取消の二重の click では、取り消しを 1 回だけ送る", async () => {
    await story((s) => {
      loaded(s)
        .send(clickedRevoke)
        .expectExact(RevokeInvitation.make({ companyId, invitationId: PENDING.id }))
        .keepPending(RevokeInvitation)
        .send(clickedRevoke)
        .expectExact(RevokeInvitation)
        .resolve(
          RevokeInvitation,
          MemberInvitationsMessage.FailedRevokeInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test.each([
    ["Forbidden", "招待を取り消す権限がありません。"],
    ["Unexpected", "招待の取り消しに失敗しました。"],
    ["TimedOut", TIMED_OUT],
  ] as const)("取り消しの %s の失敗はその失敗の文言を通知する", async (failure, text) => {
    await story((s) => {
      revoking(s)
        .resolve(RevokeInvitation, MemberInvitationsMessage.FailedRevokeInvitation({ failure }))
        .emitted(notified("Error", text));
      expect(s.model.revoking._tag).toBe("Idle");
    });
  });

  test("取り消そうとした招待がもう招待中でなければ、一覧を取り直し、取り直せたら済んでいることを伝える", async () => {
    await story((s) => {
      revoking(s)
        .resolve(RevokeInvitation, targetGone)
        .expectExact(loadOf(1, REVOKE_TARGET_GONE))
        .keepPending(LoadInvitations);
      expect(s.model.revoking._tag).toBe("Revoking");
      expect(s.current.emitted).toEqual([]);
      s.resolve(LoadInvitations, succeededLoad(1, REVOKE_TARGET_GONE, [])).emitted(
        notified("Error", "この招待は既に受諾されたか、取り消されています。"),
      );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [] });
      expect(s.model.revoking._tag).toBe("Idle");
    });
  });

  test("もう招待中でない招待の後の取り直しが失敗したら、古い一覧を残し、表示の更新の失敗を伝える", async () => {
    await story((s) => {
      revoking(s)
        .resolve(RevokeInvitation, targetGone)
        .resolve(LoadInvitations, failedLoad(1, REVOKE_TARGET_GONE, "Unexpected"))
        .emitted(
          notified(
            "Error",
            "この招待は既に受諾されたか、取り消されていますが、表示の更新に失敗しました。ページを再読み込みしてください。",
          ),
        );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [PENDING] });
      expect(s.model.revoking._tag).toBe("Idle");
    });
  });

  test("取り直しの失敗では古い一覧を残し、表示の更新の失敗を通知する", async () => {
    await story((s) => {
      revoking(s)
        .resolve(RevokeInvitation, succeededRevoke)
        .expectExact(loadOf(1, REVOKED))
        .resolve(LoadInvitations, failedLoad(1, REVOKED, "Unexpected"))
        .emitted(
          notified(
            "Error",
            "招待を取り消しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
          ),
        );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [PENDING] });
      expect(s.model.revoking._tag).toBe("Idle");
    });
  });

  test("事業所の切り替えの途中は取り消しを送らず状態を変えず、切り替えが済むと送れる", async () => {
    await story((s) => {
      loaded(s).shared(PageOperations, { ...COMPANY_IDLE, isCompanyChanging: true });
      const before = s.model;
      s.send(clickedRevoke).expectExact();
      expect(s.model).toEqual(before);
      s.shared(PageOperations, COMPANY_IDLE)
        .send(clickedRevoke)
        .expectExact(RevokeInvitation)
        .resolve(
          RevokeInvitation,
          MemberInvitationsMessage.FailedRevokeInvitation({ failure: "Unauthorized" }),
        )
        .emitted(REQUIRED_SIGN_IN);
    });
  });

  test("二重に届いた送信と取り消しの結果は、2 回目には何も変えず、何も知らせない", async () => {
    await story((s) => {
      loaded(s);
      const settled = s.model;
      s.send(succeededCreate())
        .send(MemberInvitationsMessage.FailedCreateInvitation({ failure: "Forbidden" }))
        .send(succeededRevoke)
        .send(MemberInvitationsMessage.FailedRevokeInvitation({ failure: "Forbidden" }))
        .expectExact();
      expect(s.model).toEqual(settled);
      expect(s.current.emitted).toEqual([]);
    });
  });
});

describe("送信と取り消しが重なる", () => {
  test("古い取り直しの結果は一覧を戻さないが、その操作の印を外して成功を通知する", async () => {
    await story((s) => {
      sending(s)
        .resolve(CreateInvitation, succeededCreate())
        .expectExact(loadOf(1, SENT))
        .keepPending(LoadInvitations)
        .send(clickedRevoke)
        .resolve(RevokeInvitation, succeededRevoke)
        .resolve(loadOf(2, REVOKED), succeededLoad(2, REVOKED, []))
        .emitted(notified("Success", "招待を取り消しました。"));
      expect(s.model.sending._tag).toBe("Submitting");
      s.resolve(loadOf(1, SENT), succeededLoad(1, SENT)).emitted(
        notified("Success", "招待を送信しました。"),
      );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [] });
      expect(s.model.sending._tag).toBe("Idle");
    });
  });

  test("送信の後に届いた初回の一覧も映し、取り直しが失敗しても一覧を失敗にしない", async () => {
    await story((s) => {
      s.keepPending(LoadInvitations)
        .send(updatedEmail("new@example.com"))
        .send(submitted)
        .resolve(CreateInvitation, succeededCreate())
        .resolve(loadOf(0, Reload.Opened()), succeededLoad(0, Reload.Opened()))
        .resolve(loadOf(1, SENT), failedLoad(1, SENT, "Unexpected"))
        .emitted(
          notified(
            "Error",
            "招待を送信しましたが、表示の更新に失敗しました。ページを再読み込みしてください。",
          ),
        );
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [PENDING] });
    });
  });

  test("新しい一覧を映した後に古い取り直しが失敗しても、表示の更新の失敗とは言わず、操作の完了を通知する", async () => {
    await story((s) => {
      sending(s)
        .resolve(CreateInvitation, succeededCreate())
        .keepPending(LoadInvitations)
        .send(clickedRevoke)
        .resolve(RevokeInvitation, succeededRevoke)
        .resolve(loadOf(2, REVOKED), succeededLoad(2, REVOKED, []))
        .emitted(notified("Success", "招待を取り消しました。"))
        .resolve(loadOf(1, SENT), failedLoad(1, SENT, "Unexpected"))
        .emitted(notified("Success", "招待を送信しました。"));
      expect(s.model.pending).toMatchObject({ _tag: "Loaded", invitations: [] });
      expect(s.model.sending._tag).toBe("Idle");
    });
  });

  test("古い訪問の送信の結果は今の画面を変えない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen } = yield* openInvitationsHost(api.layer);
        yield* arrived;
        api.answer(0, invitationsAnswer());
        yield* arrived;
        yield* play.type(EMAIL_INPUT, "new@example.com");
        yield* play.click(INVITE);
        yield* arrived;
        reopen();
        yield* play.expect(EMAIL_INPUT).toHaveValue("");
        yield* arrived;
        api.answer(2, invitationsAnswer(invitationOnWire("invitation-1", PENDING.email)));
        yield* arrived;
        yield* play.type(EMAIL_INPUT, "draft@example.com");
        expect(api.requests[1]?.signal?.aborted).toBe(false);
        api.answer(1, createdOnWire("new@example.com"));
        yield* arrived;
        yield* play.expect(EMAIL_INPUT).toHaveValue("draft@example.com");
        yield* play.expect(Locator.text(PENDING.email)).toExist();
        expect(api.requests.map(({ path }) => path)).toEqual([
          PENDING_PATH,
          PENDING_PATH,
          PENDING_PATH,
        ]);
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("取り消しの途中で page を離れても、送った要求を中断しない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen } = yield* openInvitationsHost(api.layer);
        yield* arrived;
        api.answer(0, invitationsAnswer(invitationOnWire("invitation-1", PENDING.email)));
        yield* arrived;
        yield* play.click(REVOKE);
        yield* arrived;
        reopen();
        yield* play.expect(REVOKE).toBeAbsent();
        yield* arrived;
        expect(api.requests[1]?.path).toBe(`${PENDING_PATH}/invitation-1/revoke`);
        expect(api.requests[1]?.signal?.aborted).toBe(false);
      }),
    );
  });
});
