import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { Switching } from "../../account/current-company";
import { CompaniesPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import {
  CompaniesMessage,
  CompaniesNoDeps,
  LeaveCompany,
  ReadSignedInUserId,
} from "../pages/Companies";
import { COMPANY_NAME, CREATE, NAME_INPUT, OPEN_ADDITION } from "./add-company-play";
import {
  ADD_COMPANY,
  addedCompany,
  CANDIDATES_OF_A,
  companiesApi,
  OWNED_COMPANY,
  MANAGED_COMPANY,
  type CompaniesOpened,
  leaveButtonOf,
  leavePathOf,
  MEMBERSHIPS_OF_BOTH,
  refuseLeaveOfSoleOwner,
  MATE,
  runCompaniesPage,
  settledClick,
  SWITCH,
  TRANSFER_OF_A,
} from "./companies-play";
import {
  OPEN_TRANSFER,
  SELF_USER_ID,
  TRANSFER,
} from "../../shared/__tests__/ownership-transfer-screen";

const IDLE = { isCompanyChanging: false, isPageOperating: false };

const completedReadUserId = CompaniesMessage.CompletedReadSignedInUserId({
  maybeUserId: Option.some(SELF_USER_ID),
});
const clickedLeave = CompaniesMessage.ClickedLeaveCompany({
  companyId: OWNED_COMPANY.companyId,
  companyName: OWNED_COMPANY.companyName,
});
const clickedSwitch = CompaniesMessage.ClickedSwitchCompany({
  companyId: MANAGED_COMPANY.companyId,
});
const leftA = CompaniesMessage.SucceededLeaveCompany({ companyName: OWNED_COMPANY.companyName });
const failedLeave = (
  failure: Parameters<typeof CompaniesMessage.FailedLeaveCompany>[0]["failure"],
) => CompaniesMessage.FailedLeaveCompany({ companyId: OWNED_COMPANY.companyId, failure });
const transferredToMate = CompaniesMessage.TransferredOwnership({ memberLabel: MATE.label });

const updatedCompanyState = (doneText: string, actionText: string) =>
  CompaniesPageEvents.UpdatedCompanyState({
    texts: { maybeDoneText: Option.some(doneText), actionText },
  });

const LEAVE_REQUEST = LeaveCompany.make({
  companyId: OWNED_COMPANY.companyId,
  companyName: OWNED_COMPANY.companyName,
  selfUserId: SELF_USER_ID,
});

const openedStory = Effect.map(
  Story.make(CompaniesNoDeps, {
    companyMemberships: MEMBERSHIPS_OF_BOTH,
    switching: Switching.Idle(),
    focusesTitle: false,
  }),
  (s) => s.shared(PageOperations, IDLE),
);

type CompaniesStory = Effect.Success<typeof openedStory>;

const story = (body: (s: CompaniesStory) => void) => runScoped(Effect.map(openedStory, body));

const signedIn = (s: CompaniesStory) => s.resolve(ReadSignedInUserId, completedReadUserId);

const leaving = (s: CompaniesStory) => signedIn(s).send(clickedLeave);

const refusedAsSoleOwner = (s: CompaniesStory) =>
  leaving(s).resolve(LeaveCompany, failedLeave("LastOwner"));

const ALERT = HtmlLocator.role("alert");

const refuseLeavingA = (opened: CompaniesOpened) =>
  Effect.gen(function* () {
    refuseLeaveOfSoleOwner(opened.api);
    yield* settledClick(opened, leaveButtonOf(OWNED_COMPANY));
  });

const runOpened = <E>(body: (opened: CompaniesOpened) => Effect.Effect<void, E>) =>
  runCompaniesPage(companiesApi(), MEMBERSHIPS_OF_BOTH, body);

describe("事業所の一覧を開く", () => {
  test("開くとログイン中の利用者の id を読む", async () => {
    await story((s) => {
      s.expectExact(ReadSignedInUserId);
      signedIn(s);
      expect(s.model.maybeSelfUserId).toEqual(Option.some(SELF_USER_ID));
    });
  });

  test("利用者の id が分かるまでは抜けられない", async () => {
    await story((s) => {
      s.keepPending(ReadSignedInUserId).send(clickedLeave).expectExact(ReadSignedInUserId);
      expect(s.model.leaving._tag).toBe("Idle");
      signedIn(s);
    });
  });
});

describe("事業所から抜ける", () => {
  test("抜けるの二重の click では離脱を 1 回だけ送る", async () => {
    await story((s) => {
      leaving(s)
        .expectExact(LEAVE_REQUEST)
        .keepPending(LeaveCompany)
        .send(clickedLeave)
        .expectExact(LeaveCompany)
        .resolve(LeaveCompany, leftA)
        .emitted(updatedCompanyState("「事業所A」から抜けました。", "事業所から抜けました"));
    });
  });

  test("離脱の成功で事業所の状態の読み直しを頼み、抜けた事業所の名前で知らせる", async () => {
    await story((s) => {
      leaving(s)
        .resolve(LeaveCompany, leftA)
        .emitted(updatedCompanyState("「事業所A」から抜けました。", "事業所から抜けました"));
      expect(s.model.leaving._tag).toBe("Idle");
    });
  });

  test("唯一の OWNER の離脱が拒まれると、委譲を促す印を付け、通知は出さない", async () => {
    await story((s) => {
      refusedAsSoleOwner(s);
      expect(s.model.leaving).toEqual({
        _tag: "RefusedAsSoleOwner",
        companyId: OWNED_COMPANY.companyId,
      });
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("離脱の想定外の失敗は、抜けられなかった旨を通知する", async () => {
    await story((s) => {
      leaving(s)
        .resolve(LeaveCompany, failedLeave("Unexpected"))
        .emitted(
          CompaniesPageEvents.Notified({
            tone: "Error",
            text: "事業所から抜けられませんでした。",
          }),
        );
    });
  });

  test("離脱の時間切れは、操作が済んだか確かめられなかった旨を通知する", async () => {
    await story((s) => {
      leaving(s)
        .resolve(LeaveCompany, failedLeave("TimedOut"))
        .emitted(
          CompaniesPageEvents.Notified({
            tone: "Error",
            text: "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。",
          }),
        );
    });
  });

  test("次に抜ける操作を始めると、前の委譲を促す印を消す", async () => {
    await story((s) => {
      refusedAsSoleOwner(s).send(
        CompaniesMessage.ClickedLeaveCompany({
          companyId: MANAGED_COMPANY.companyId,
          companyName: MANAGED_COMPANY.companyName,
        }),
      );
      expect(s.model.leaving._tag).toBe("Leaving");
      s.resolve(LeaveCompany, leftA).emitted(
        updatedCompanyState("「事業所A」から抜けました。", "事業所から抜けました"),
      );
    });
  });

  test("古い画面の離脱の結果は今の画面を変えない", async () => {
    await runOpened((opened) =>
      Effect.gen(function* () {
        const held = opened.api.hold(leavePathOf(MANAGED_COMPANY));
        yield* settledClick(opened, leaveButtonOf(MANAGED_COMPANY));
        yield* opened.reopen;
        yield* opened.play.expect(leaveButtonOf(MANAGED_COMPANY)).toHaveAttributes(ENABLED);
        held[0]?.(refused(409, "LastOwner"));
        yield* arrived;
        yield* opened.play.expect(ALERT).toBeAbsent();
        yield* opened.play.expect(OPEN_TRANSFER).toBeAbsent();
        expect(opened.api.countOf(leavePathOf(MANAGED_COMPANY))).toBe(1);
      }),
    );
  });

  test("送信中でない時に届いた離脱の結果は、状態を変えず、何も頼まない", async () => {
    await story((s) => {
      signedIn(s);
      const idle = s.model;
      s.send(leftA).send(failedLeave("LastOwner")).send(failedLeave("Unauthorized")).expectExact();
      expect(s.model).toEqual(idle);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("離脱の間は一覧の切替を頼まない", async () => {
    await story((s) => {
      leaving(s).keepPending(LeaveCompany).send(clickedSwitch);
      expect(s.current.emitted).toEqual([]);
      s.resolve(LeaveCompany, Component.noop);
    });
  });

  test("離脱していない時の一覧の切替は、選んだ事業所への切り替えを頼む", async () => {
    await story((s) => {
      signedIn(s)
        .send(clickedSwitch)
        .emitted(CompaniesPageEvents.SelectedCompany({ companyId: MANAGED_COMPANY.companyId }));
    });
  });

  test("事業所の切り替えか読み直しの途中は、抜ける要求を送らず状態を変えない", async () => {
    await story((s) => {
      signedIn(s).shared(PageOperations, { isCompanyChanging: true, isPageOperating: false });
      const before = s.model;
      s.send(clickedLeave).expectExact();
      expect(s.model).toEqual(before);
      s.shared(PageOperations, IDLE)
        .send(clickedLeave)
        .expectExact(LeaveCompany)
        .resolve(LeaveCompany, Component.noop);
    });
  });
});

describe("事業所の追加とオーナーの委譲", () => {
  test("追加の二重の submit は作成を 1 回だけ送り、成功で作った事業所の名前で知らせる", async () => {
    await runOpened((opened) =>
      Effect.gen(function* () {
        const { play, api } = opened;
        const held = api.hold(ADD_COMPANY);
        yield* play.click(OPEN_ADDITION);
        yield* play.type(NAME_INPUT, ` ${COMPANY_NAME} `);
        yield* settledClick(opened, CREATE);
        yield* play.click(CREATE);
        yield* play.expectIgnored();
        held[0]?.(addedCompany());
        yield* arrived;
        expect(api.countOf(ADD_COMPANY)).toBe(1);
        expect(api.bodyOf(ADD_COMPANY)).toEqual({ name: COMPANY_NAME, org_code: "CORPORATE" });
        expect(play.root.emitted).toEqual([
          updatedCompanyState(
            "「新事業所」を作成し、現在の事業所に切り替えました。",
            "事業所を作成しました",
          ),
        ]);
      }),
    );
  });

  test("委譲の成功で離脱を止めた印を消し、委譲した相手の名前で知らせる", async () => {
    await story((s) => {
      refusedAsSoleOwner(s)
        .send(transferredToMate)
        .emitted(updatedCompanyState("メイト にオーナーを委譲しました。", "オーナーを委譲しました"))
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.leaving._tag).toBe("Idle");
    });
  });

  test("離脱が拒まれて「抜ける」が「オーナーを委譲」に替わると、focus はその button へ移る", async () => {
    await runOpened((opened) =>
      Effect.gen(function* () {
        yield* opened.play.focus(leaveButtonOf(OWNED_COMPANY));
        yield* refuseLeavingA(opened);
        yield* opened.play.expect(OPEN_TRANSFER).toBeFocused();
      }),
    );
  });

  test("委譲が通った後も、閉じる途中の dialog を消さずに切替を止め続け、page の見出しへ focus を移す", async () => {
    await runOpened((opened) =>
      Effect.gen(function* () {
        const { play, api } = opened;
        yield* refuseLeavingA(opened);
        yield* play.expect(SWITCH).toHaveAttributes(ENABLED);
        yield* settledClick(opened, OPEN_TRANSFER);
        yield* settledClick(opened, TRANSFER);
        expect(api.countOf(TRANSFER_OF_A)).toBe(1);
        yield* play.expect(ALERT).toBeAbsent();
        yield* play.expect(OPEN_TRANSFER).toBeAbsent();
        yield* play.expect(SWITCH).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(HtmlLocator.role("heading", { name: "所属事業所" })).toBeFocused();
        expect(play.root.emitted).toEqual([
          updatedCompanyState("メイト にオーナーを委譲しました。", "オーナーを委譲しました"),
        ]);
      }),
    );
  });
});

describe("session の切れた操作", () => {
  test("離脱・追加・委譲の一覧が Unauthorized を受けると、ログインを求める", async () => {
    const emittedAfter = <E>(operate: (opened: CompaniesOpened) => Effect.Effect<void, E>) =>
      runCompaniesPage(companiesApi(), MEMBERSHIPS_OF_BOTH, (opened) =>
        operate(opened).pipe(Effect.map(() => [...opened.play.root.emitted])),
      );
    const unauthorized = () => refused(401, "Unauthorized");

    expect(
      await emittedAfter((opened) =>
        Effect.gen(function* () {
          opened.api.answerWith(leavePathOf(OWNED_COMPANY), unauthorized);
          yield* settledClick(opened, leaveButtonOf(OWNED_COMPANY));
        }),
      ),
    ).toEqual([CompaniesPageEvents.RequiredSignIn()]);
    expect(
      await emittedAfter((opened) =>
        Effect.gen(function* () {
          opened.api.answerWith(ADD_COMPANY, unauthorized);
          yield* opened.play.click(OPEN_ADDITION);
          yield* opened.play.type(NAME_INPUT, COMPANY_NAME);
          yield* settledClick(opened, CREATE);
        }),
      ),
    ).toEqual([CompaniesPageEvents.RequiredSignIn()]);
    expect(
      await emittedAfter((opened) =>
        Effect.gen(function* () {
          opened.api.answerWith(CANDIDATES_OF_A, unauthorized);
          yield* refuseLeavingA(opened);
          yield* settledClick(opened, OPEN_TRANSFER);
        }),
      ),
    ).toEqual([CompaniesPageEvents.RequiredSignIn()]);
  });
});

describe("追加と委譲の失敗", () => {
  test("最後の所属から抜けた後は、離脱の途中のまま画面を変えない", async () => {
    await story((s) => {
      leaving(s).resolve(LeaveCompany, Component.noop);
      expect(s.model.leaving._tag).toBe("Leaving");
      expect(s.current.emitted).toEqual([]);
    });
  });
});
