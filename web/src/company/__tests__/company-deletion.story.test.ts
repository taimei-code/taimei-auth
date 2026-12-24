import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { askedToClose, keptWhileClosing } from "../../shared/__tests__/settled-dialog";
import {
  CompanyDeletionEvents,
  CompanyDeletionMessage,
  CompanyDeletionNoDeps,
  DeleteCompany,
} from "../company-deletion";
import { OWNED_COMPANY } from "./companies-play";
import { CANCEL_DELETION, CONFIRM_DELETION, OPEN_DELETION } from "./company-settings-play";

const COMPANY_NAME = OWNED_COMPANY.companyName;

const PROPS = {
  companyId: OWNED_COMPANY.companyId,
  companyName: COMPANY_NAME,
  isLastCompany: false,
  isSaving: false,
};

const IDLE = { isCompanyChanging: false, isPageOperating: false };

const clickedDelete = CompanyDeletionMessage.ClickedDeleteCompany();
const requestedClose = CompanyDeletionMessage.RequestedCloseConfirmation();
const settledClose = CompanyDeletionMessage.SettledConfirmationClose();
const confirmed = CompanyDeletionMessage.ClickedConfirmDeletion();
const succeeded = CompanyDeletionMessage.SucceededDeleteCompany({ companyName: COMPANY_NAME });
const refusedDeletion = CompanyDeletionMessage.FailedDeleteCompany({ failure: "Forbidden" });

const DELETED = CompanyDeletionEvents.DeletedCompany({ companyName: COMPANY_NAME });
const NOTIFIED_REFUSAL = CompanyDeletionEvents.Notified({
  tone: "Error",
  text: "この事業所を削除する権限がないか、既に削除されています。",
});

const deletionStory = (props: typeof PROPS) =>
  Effect.map(Story.make(CompanyDeletionNoDeps, props), (s) => s.shared(PageOperations, IDLE));

type DeletionStory = Effect.Success<ReturnType<typeof deletionStory>>;

const story = (body: (s: DeletionStory) => void, props = PROPS) =>
  runScoped(Effect.map(deletionStory(props), body));

const deleting = (s: DeletionStory) =>
  s.send(clickedDelete).send(confirmed).expectExact(DeleteCompany);

const phaseOf = (s: DeletionStory) => s.model.confirmation._tag;

const deletionScene = Effect.map(HtmlScene.make(CompanyDeletionNoDeps, PROPS), (s) =>
  s.shared(PageOperations, IDLE),
);

type DeletionScene = Effect.Success<typeof deletionScene>;

const DIALOG_KEY = "company-deletion";

const CLOSE_REQUESTS = [
  ["キャンセルの操作", (s: DeletionScene) => s.click(CANCEL_DELETION)],
  ["閉じる要求 (Esc と閉じるボタン)", (s: DeletionScene) => askedToClose(s, DIALOG_KEY)],
] as const;

describe("事業所の削除の確認の dialog", () => {
  test.each(
    CLOSE_REQUESTS,
  )("%s の後、閉じる animation の間に確定を送っても、削除を送らず状態を変えない", async (_name, close) => {
    await runScoped(
      Effect.map(deletionScene, (s) => {
        s.click(OPEN_DELETION).expect(CONFIRM_DELETION).toExist();
        close(s);
        keptWhileClosing(s, DIALOG_KEY).expect(CONFIRM_DELETION).toBeAbsent().expectExact();
      }),
    );
    await story((s) => {
      s.send(clickedDelete).send(requestedClose);
      const closing = s.model;
      expect(phaseOf(s)).toBe("Closing");
      s.send(confirmed).expectExact();
      expect(s.model).toEqual(closing);
    });
  });

  test("削除できると、dialog が閉じ始めた時に 1 回だけ削除した旨を報告する", async () => {
    await story((s) => {
      deleting(s).resolve(DeleteCompany, succeeded).emitted(DELETED);
      expect(phaseOf(s)).toBe("Closing");
      s.send(succeeded).send(settledClose).expectExact();
      expect(phaseOf(s)).toBe("Closed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("削除が拒まれると、dialog が閉じ始めた時に文言を error で通知する", async () => {
    await story((s) => {
      deleting(s).resolve(DeleteCompany, refusedDeletion).emitted(NOTIFIED_REFUSAL);
      expect(phaseOf(s)).toBe("Closing");
      s.send(refusedDeletion).send(settledClose).expectExact();
      expect(phaseOf(s)).toBe("Closed");
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("削除の応答を待つ間と、閉じる animation の間は、閉じる操作と 2 回目の確定を受けず、閉じ切ると押せる", async () => {
    await story((s) => {
      deleting(s).keepPending(DeleteCompany);
      const waiting = s.model;
      s.send(requestedClose).send(confirmed).send(clickedDelete).expectExact(DeleteCompany);
      expect(s.model).toEqual(waiting);
      s.resolve(DeleteCompany, refusedDeletion).emitted(NOTIFIED_REFUSAL);
      const closing = s.model;
      s.send(requestedClose).send(confirmed).send(clickedDelete).expectExact();
      expect(s.model).toEqual(closing);
      s.send(settledClose).send(clickedDelete);
      expect(phaseOf(s)).toBe("Confirming");
    });
  });

  test("保存の送信中と、事業所の切り替えか読み直しの途中は、確定を送っても削除を送らない", async () => {
    const ignoresConfirmation = (s: DeletionStory) => {
      const asking = s.model;
      s.send(confirmed).expectExact();
      expect(s.model).toEqual(asking);
    };
    await story(
      (s) => {
        ignoresConfirmation(s.send(clickedDelete));
      },
      { ...PROPS, isSaving: true },
    );
    await story((s) => {
      ignoresConfirmation(
        s.send(clickedDelete).shared(PageOperations, { ...IDLE, isCompanyChanging: true }),
      );
    });
  });
});
