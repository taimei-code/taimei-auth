import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { Locator, Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, runHoldingSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";
import {
  LoadCandidates,
  OwnershipTransferEvents,
  OwnershipTransferMessage,
  OwnershipTransferNoDeps,
  TransferOwnership,
} from "../ownership-transfer";
import {
  CLOSE_TRANSFER,
  TRANSFER_DIALOG,
  openTransferHost,
  TRANSFER_PROPS,
} from "./ownership-transfer-play";
import {
  membersOnWire,
  OPEN_TRANSFER,
  SELF_USER_ID,
  TRANSFER,
} from "../../shared/__tests__/ownership-transfer-screen";

const CANDIDATE = { userId: "user-mate", label: "メイト" };

const clickedOpen = OwnershipTransferMessage.ClickedTransferOwnership();
const requestedClose = OwnershipTransferMessage.RequestedCloseConfirmation();
const settledClose = OwnershipTransferMessage.SettledConfirmationClose();
const loaded = OwnershipTransferMessage.SucceededLoadCandidates({ candidates: [CANDIDATE] });
const clickedTransfer = OwnershipTransferMessage.ClickedTransfer({ candidate: CANDIDATE });
const succeeded = OwnershipTransferMessage.SucceededTransferOwnership({
  memberLabel: CANDIDATE.label,
});

type Failure = Parameters<typeof OwnershipTransferMessage.FailedTransferOwnership>[0]["failure"];

const failedLoad = (failure: Failure) => OwnershipTransferMessage.FailedLoadCandidates({ failure });

const failedTransfer = (failure: Failure) =>
  OwnershipTransferMessage.FailedTransferOwnership({ failure });

const TRANSFERRED = OwnershipTransferEvents.TransferredOwnership({
  memberLabel: CANDIDATE.label,
});

const transferStory = Effect.map(Story.make(OwnershipTransferNoDeps, TRANSFER_PROPS), (s) =>
  s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
);

type TransferStory = Effect.Success<typeof transferStory>;

const story = (body: (s: TransferStory) => void) => runScoped(Effect.map(transferStory, body));

const opening = (s: TransferStory) => s.send(clickedOpen).expectExact(LoadCandidates);

const choosing = (s: TransferStory) => opening(s).resolve(LoadCandidates, loaded);

const transferring = (s: TransferStory) =>
  choosing(s).send(clickedTransfer).expectExact(TransferOwnership);

const transferred = (s: TransferStory) =>
  transferring(s).resolve(TransferOwnership, succeeded).emitted(TRANSFERRED);

const phaseOf = (s: TransferStory) => s.model.confirmation._tag;

const draftOf = (s: TransferStory) =>
  Option.getOrUndefined(ConfirmationDialog.contextOf(s.model.confirmation))?.draft;

const LISTED = [["user-mate", "メイト"]] as const;
const LISTED_BEFORE = [["user-old", "古い候補"]] as const;

describe("委譲の候補の読み込み", () => {
  test("開くと、開いた事業所の候補を読む", async () => {
    await story((s) => {
      s.send(clickedOpen)
        .expectExact(LoadCandidates.make({ companyId: "company-a", selfUserId: SELF_USER_ID }))
        .resolve(LoadCandidates, loaded);
      expect(draftOf(s)?.candidates).toEqual({ _tag: "Loaded", candidates: [CANDIDATE] });
    });
  });

  test("委譲の dialog を閉じて開き直した後に届いた古い一覧は描かない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        yield* play.click(CLOSE_TRANSFER);
        yield* play.expect(TRANSFER_DIALOG).toBeAbsent();
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        expect(api.requests).toHaveLength(2);
        api.answer(0, membersOnWire(...LISTED_BEFORE));
        yield* arrived;
        yield* play.expect(Locator.text("古い候補")).toBeAbsent();
        yield* play.expect(Locator.text("読み込み中…")).toExist();
        api.answer(1, membersOnWire(...LISTED));
        yield* arrived;
        yield* play.expect(Locator.text("メイト")).toExist();
      }),
    );
  });

  test("page を作り直した後に届いた、作り直す前の要求の一覧は描かない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        reopen();
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        expect(api.requests).toHaveLength(2);
        api.answer(0, membersOnWire(...LISTED_BEFORE));
        yield* arrived;
        yield* play.expect(Locator.text("古い候補")).toBeAbsent();
        yield* play.expect(Locator.text("読み込み中…")).toExist();
      }),
    );
  });

  test("委譲の候補の取得が想定外の失敗をすると、取得の失敗の状態にする", async () => {
    await story((s) => {
      opening(s).resolve(LoadCandidates, failedLoad("Unexpected"));
      expect(draftOf(s)?.candidates).toEqual({ _tag: "Failed", failure: "Unexpected" });
      expect(phaseOf(s)).toBe("Confirming");
    });
  });

  test("候補の取得が Unauthorized を受けると、dialog を閉じた後でもログインを求める", async () => {
    await story((s) => {
      opening(s)
        .keepPending(LoadCandidates)
        .send(requestedClose)
        .send(settledClose)
        .resolve(LoadCandidates, failedLoad("Unauthorized"))
        .emitted(OwnershipTransferEvents.RequiredSignIn());
    });
  });
});

describe("オーナーの委譲の送信", () => {
  test("委譲の二重の click は、選んだ相手への委譲を 1 回だけ送る", async () => {
    await story((s) => {
      choosing(s)
        .send(clickedTransfer)
        .expectExact(TransferOwnership.make({ companyId: "company-a", candidate: CANDIDATE }))
        .keepPending(TransferOwnership)
        .send(clickedTransfer)
        .expectExact(TransferOwnership)
        .resolve(TransferOwnership, succeeded)
        .emitted(TRANSFERRED);
    });
  });

  test("委譲の成功は、dialog が閉じ始める時に 1 回だけ報告し、閉じ終わりには出し直さない", async () => {
    await story((s) => {
      transferred(s);
      expect(phaseOf(s)).toBe("Closing");
      s.send(settledClose).expectExact();
      expect(phaseOf(s)).toBe("Closed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("二重に届いた委譲の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await story((s) => {
      transferred(s);
      const closing = s.model;
      s.send(succeeded)
        .send(failedTransfer("Unauthorized"))
        .send(failedTransfer("Unexpected"))
        .expectExact();
      expect(s.model).toEqual(closing);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("委譲の候補を読み、委譲が失敗すると dialog の中に委譲の失敗の文言を出す", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        api.answer(0, membersOnWire(...LISTED));
        yield* arrived;
        yield* play.click(TRANSFER);
        yield* arrived;
        api.answer(1, {}, 500);
        yield* arrived;
        yield* play
          .expect(Locator.inside(TRANSFER_DIALOG, Locator.text("オーナー委譲に失敗しました。")))
          .toExist();
        yield* play.expect(TRANSFER).toHaveAttributes(ENABLED);
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("委譲が Unauthorized を受けると、送信中のままログインを求める", async () => {
    await story((s) => {
      transferring(s)
        .resolve(TransferOwnership, failedTransfer("Unauthorized"))
        .emitted(OwnershipTransferEvents.RequiredSignIn());
      expect(phaseOf(s)).toBe("Submitting");
    });
  });

  test("委譲の送信中は dialog を閉じる要求を捨てる", async () => {
    await story((s) => {
      transferring(s).keepPending(TransferOwnership);
      const sending = s.model;
      s.send(requestedClose).send(settledClose);
      expect(s.model).toEqual(sending);
      s.resolve(TransferOwnership, succeeded).emitted(TRANSFERRED);
    });
  });

  test("事業所の切り替えの途中は委譲を送らず状態を変えず、切り替えが済むと送れる", async () => {
    await story((s) => {
      choosing(s).shared(PageOperations, { isCompanyChanging: true, isPageOperating: false });
      const before = s.model;
      s.send(clickedTransfer).expectExact();
      expect(s.model).toEqual(before);
      s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false })
        .send(clickedTransfer)
        .expectExact(TransferOwnership)
        .resolve(TransferOwnership, succeeded)
        .emitted(TRANSFERRED);
    });
  });
});

describe("委譲の dialog を取り消した後", () => {
  test("閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に委譲を押しても、委譲を送らず状態を変えない", async () => {
    await story((s) => {
      choosing(s).send(requestedClose);
      const closing = s.model;
      expect(phaseOf(s)).toBe("Closing");
      s.send(clickedTransfer).expectExact();
      expect(s.model).toEqual(closing);
    });
  });

  test("閉じる animation の間に開き直した後に届いた、開く前の古い一覧は描かない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        const stale = api.requests[0]?.signal;
        yield* play.click(CLOSE_TRANSFER);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        expect(stale?.aborted).toBe(true);
        api.answer(0, membersOnWire(...LISTED_BEFORE));
        yield* arrived;
        yield* play.expect(Locator.text("古い候補")).toBeAbsent();
      }),
    );
  });
});

describe("page が開くボタンを出さなくした後と、page を離れた後の委譲", () => {
  test("開くボタンは消え、開いている dialog と候補は残る", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, hideOpener } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        api.answer(0, membersOnWire(...LISTED));
        yield* arrived;
        hideOpener();
        yield* play.expect(TRANSFER_DIALOG).toExist();
        yield* play.expect(TRANSFER).toExist();
        yield* play.click(CLOSE_TRANSFER);
        yield* play.expect(TRANSFER_DIALOG).toBeAbsent();
        yield* play.expect(OPEN_TRANSFER).toBeAbsent();
      }),
    );
  });

  test("dialog を開いた後に親が渡す事業所が変わっても、開いた時の事業所の委譲を送る", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, changeCompany } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        api.answer(0, membersOnWire(...LISTED));
        yield* arrived;
        changeCompany({ companyId: "company-b", companyName: "事業所B" });
        yield* play.expect(Locator.text("「事業所A」のオーナーを")).toExist();
        yield* play.click(TRANSFER);
        yield* arrived;
        expect(api.requests[1]?.path).toBe("/api/account/companies/company-a/transfer-ownership");
      }),
    );
  });

  test("委譲の途中で page を離れても、送った要求を中断しない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen } = yield* openTransferHost(api.layer);
        yield* play.click(OPEN_TRANSFER);
        yield* arrived;
        api.answer(0, membersOnWire(...LISTED));
        yield* arrived;
        yield* play.click(TRANSFER);
        yield* arrived;
        reopen();
        yield* play.expect(TRANSFER_DIALOG).toBeAbsent();
        yield* arrived;
        expect(api.requests[1]?.path).toBe("/api/account/companies/company-a/transfer-ownership");
        expect(api.requests[1]?.signal?.aborted).toBe(false);
      }),
    );
  });
});
