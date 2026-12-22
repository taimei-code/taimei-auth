import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { Locator, Story } from "effect/ui/testing";

import { PageOperations } from "../../account/page-operations";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, runHoldingSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";
import {
  AddCompany,
  CompanyAdditionEvents,
  CompanyAdditionMessage,
  CompanyAdditionNoDeps,
} from "../add-company";
import {
  ADD_FAILED,
  COMPANY_NAME,
  CREATE,
  ADDITION_DIALOG,
  NAME_ERROR,
  NAME_INPUT,
  OPEN_ADDITION,
  openAdditionHost,
} from "./add-company-play";

const clickedAdd = CompanyAdditionMessage.ClickedAddCompany();
const requestedClose = CompanyAdditionMessage.RequestedClose();
const settledClose = CompanyAdditionMessage.SettledClose();
const submitted = CompanyAdditionMessage.SubmittedAddCompanyForm();
const succeeded = CompanyAdditionMessage.SucceededAddCompany({ companyName: COMPANY_NAME });
const updatedName = (value: string) => CompanyAdditionMessage.UpdatedName({ value });
const failed = (
  failure: Parameters<typeof CompanyAdditionMessage.FailedAddCompany>[0]["failure"],
) => CompanyAdditionMessage.FailedAddCompany({ failure });

const ADDED = CompanyAdditionEvents.AddedCompany({ companyName: COMPANY_NAME });

const CREATED_ON_WIRE = {
  company: {
    id: "company-new",
    name: COMPANY_NAME,
    org_code: "CORPORATE",
    activation_status: "ACTIVE",
    created_at: "2026-01-01T00:00:00.000Z",
  },
  membership: {
    id: "membership-new",
    role: "OWNER",
    company_id: "company-new",
    joined_at: "2026-01-01T00:00:00.000Z",
  },
};

const additionStory = Effect.map(Story.make(CompanyAdditionNoDeps, {}), (s) =>
  s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
);

type AdditionStory = Effect.Success<typeof additionStory>;

const story = (body: (s: AdditionStory) => void) => runScoped(Effect.map(additionStory, body));

const typed = (s: AdditionStory) => s.send(clickedAdd).send(updatedName(COMPANY_NAME));

const submitting = (s: AdditionStory) => typed(s).send(submitted).expectExact(AddCompany);

const added = (s: AdditionStory) => submitting(s).resolve(AddCompany, succeeded).emitted(ADDED);

const phaseOf = (s: AdditionStory) => s.model.confirmation._tag;

const draftOf = (s: AdditionStory) =>
  Option.getOrUndefined(ConfirmationDialog.contextOf(s.model.confirmation))?.draft;

describe("dialog を閉じた結果の報告", () => {
  test("作成の成功は、dialog が閉じ始める時に 1 回だけ報告し、入力は閉じ終わるまで残して閉じ終わりに消す", async () => {
    await story((s) => {
      added(s);
      expect(phaseOf(s)).toBe("Closing");
      expect(draftOf(s)?.name).toBe(COMPANY_NAME);
      s.send(settledClose).expectExact();
      expect(phaseOf(s)).toBe("Closed");
      expect(JSON.stringify(s.model)).not.toContain(COMPANY_NAME);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("閉じる animation の間に届いた submit は送らない", async () => {
    await story((s) => {
      added(s);
      const closing = s.model;
      s.send(submitted).expectExact();
      expect(s.model).toEqual(closing);
    });
  });

  test("送信の途中で閉じ終わりの知らせが届いても、作成の成功を捨てずにその場で報告する", async () => {
    await story((s) => {
      submitting(s).keepPending(AddCompany).send(settledClose);
      expect(phaseOf(s)).toBe("Submitting");
      s.resolve(AddCompany, succeeded).emitted(ADDED);
    });
  });

  test("送信に失敗した dialog を閉じても、次の開くボタンは dialog を開く", async () => {
    await story((s) => {
      submitting(s)
        .resolve(AddCompany, failed("Unexpected"))
        .send(requestedClose)
        .send(settledClose);
      expect(phaseOf(s)).toBe("Closed");
      s.send(clickedAdd);
      expect(phaseOf(s)).toBe("Confirming");
      expect(draftOf(s)?.maybeRejection).toEqual(Option.none());
    });
  });

  test("二重に届いた作成の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await story((s) => {
      added(s);
      const closing = s.model;
      s.send(succeeded).send(failed("Unauthorized")).send(failed("Unexpected")).expectExact();
      expect(s.model).toEqual(closing);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("閉じる途中の dialog が page ごと無くなっても、作成の成功は親に届いている", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen, submitName } = yield* openAdditionHost(api.layer);
        yield* submitName;
        yield* arrived;
        api.answer(0, CREATED_ON_WIRE);
        yield* arrived;
        reopen();
        yield* play.expect(ADDITION_DIALOG).toBeAbsent();
        expect(play.root.emitted).toEqual([ADDED]);
      }),
    );
  });

  test("dialog を開いたまま page を作り直すと、入力を残さず閉じた状態で始まる", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen } = yield* openAdditionHost(api.layer);
        yield* play.click(OPEN_ADDITION);
        yield* play.type(NAME_INPUT, COMPANY_NAME);
        reopen();
        yield* play.expect(ADDITION_DIALOG).toBeAbsent();
        yield* play.click(OPEN_ADDITION);
        yield* play.expect(NAME_INPUT).toHaveValue("");
      }),
    );
  });

  test("閉じる途中で開き直しても、前の結果を報告し直さず、後の閉じ終わりでも出し直さない", async () => {
    await story((s) => {
      added(s).send(clickedAdd).expectExact();
      expect(phaseOf(s)).toBe("Confirming");
      expect(JSON.stringify(s.model)).not.toContain(COMPANY_NAME);
      const reopened = s.model;
      s.send(settledClose).expectExact();
      expect(s.model).toEqual(reopened);
      expect(s.current.emitted).toEqual([]);
    });
  });
});

describe("確認中の dialog の入力", () => {
  test("閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に送った submit は、作成を送らず状態を変えない", async () => {
    await story((s) => {
      typed(s).send(requestedClose);
      const closing = s.model;
      expect(phaseOf(s)).toBe("Closing");
      s.send(submitted).expectExact();
      expect(s.model).toEqual(closing);
    });
  });

  test("dialog が閉じた状態へ戻ると、入力は残らず、submit は作成を送らない", async () => {
    await story((s) => {
      typed(s).send(requestedClose).send(settledClose);
      const closed = s.model;
      expect(JSON.stringify(closed)).not.toContain(COMPANY_NAME);
      s.send(submitted).expectExact();
      expect(s.model).toEqual(closed);
    });
  });

  test("追加の送信中は dialog を閉じる要求を捨て、送信の前なら閉じる", async () => {
    await story((s) => {
      submitting(s).keepPending(AddCompany);
      const sending = s.model;
      s.send(requestedClose);
      expect(s.model).toEqual(sending);
      s.resolve(AddCompany, failed("Unexpected")).send(requestedClose);
      expect(phaseOf(s)).toBe("Closing");
    });
  });

  test("送信中に閉じる要求が届いても、応答を待ち、成功をその場で報告する", async () => {
    await story((s) => {
      submitting(s).keepPending(AddCompany).send(requestedClose);
      s.resolve(AddCompany, succeeded).emitted(ADDED);
      s.send(settledClose);
      expect(JSON.stringify(s.model)).not.toContain(COMPANY_NAME);
    });
  });

  test("閉じ終わると入力は残らず、開き直すと空の入力で始まる", async () => {
    await story((s) => {
      typed(s).send(requestedClose).send(settledClose);
      expect(JSON.stringify(s.model)).not.toContain(COMPANY_NAME);
      s.send(clickedAdd);
      expect(draftOf(s)).toEqual({
        name: "",
        orgCode: "CORPORATE",
        showsRequiredErrors: false,
        maybeRejection: Option.none(),
      });
    });
  });
});

describe("事業所の作成の送信", () => {
  test("前後の空白を除いた名前と選んだ事業形態を送り、二重の submit は 1 回だけ送る", async () => {
    await story((s) => {
      s.send(clickedAdd)
        .send(updatedName(` ${COMPANY_NAME} `))
        .send(CompanyAdditionMessage.SelectedOrgCode({ orgCode: "PERSONAL" }))
        .send(submitted)
        .expectExact(AddCompany.make({ name: COMPANY_NAME, orgCode: "PERSONAL" }))
        .keepPending(AddCompany)
        .send(submitted)
        .expectExact(AddCompany)
        .resolve(AddCompany, succeeded)
        .emitted(ADDED);
    });
  });

  test("空白だけの名前は送らず、入力を促す文言を出して欄へ focus を移す", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play } = yield* openAdditionHost(api.layer);
        yield* play.click(OPEN_ADDITION);
        yield* play.type(NAME_INPUT, "  ");
        yield* play.click(CREATE);
        yield* arrived;
        yield* play.expect(NAME_ERROR).toExist();
        yield* play.expect(NAME_INPUT).toBeFocused();
        expect(api.requests).toEqual([]);
      }),
    );
  });

  test("事業所の作成が想定外の失敗をすると、dialog の中に作成の失敗の文言を出す", async () => {
    await story((s) => {
      submitting(s).resolve(AddCompany, failed("Unexpected"));
      expect(phaseOf(s)).toBe("Confirming");
      expect(draftOf(s)).toMatchObject({
        name: COMPANY_NAME,
        maybeRejection: Option.some(ADD_FAILED),
      });
    });
  });

  test("作成が Unauthorized を受けると、送信中のままログインを求める", async () => {
    await story((s) => {
      submitting(s)
        .resolve(AddCompany, failed("Unauthorized"))
        .emitted(CompanyAdditionEvents.RequiredSignIn());
      expect(phaseOf(s)).toBe("Submitting");
    });
  });
});

describe("事業所の切り替えの途中の追加", () => {
  const whileChanging = (s: AdditionStory) =>
    s.shared(PageOperations, { isCompanyChanging: true, isPageOperating: false });

  test("submit は作成を送らず状態を変えず、切り替えが済むと送れる", async () => {
    await story((s) => {
      whileChanging(typed(s));
      const before = s.model;
      s.send(submitted).expectExact();
      expect(s.model).toEqual(before);
      s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false })
        .send(submitted)
        .expectExact(AddCompany)
        .resolve(AddCompany, succeeded)
        .emitted(ADDED);
    });
  });

  test("空の名前の submit は、切り替えの途中でも入力を促す", async () => {
    await story((s) => {
      whileChanging(s.send(clickedAdd)).send(submitted).resolve(HtmlCommand.Focus, { found: true });
      expect(draftOf(s)?.showsRequiredErrors).toBe(true);
    });
  });
});

describe("page を離れる前に送った要求の応答", () => {
  test("page を作り直した後に届いた、作り直す前の要求の失敗は、送信中の form に失敗を出さない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen, submitName } = yield* openAdditionHost(api.layer);
        yield* submitName;
        yield* arrived;
        reopen();
        yield* submitName;
        yield* arrived;
        expect(api.requests).toHaveLength(2);
        api.answer(0, {}, 500);
        yield* arrived;
        yield* play.expect(NAME_INPUT).toBeDisabled();
        yield* play.expect(Locator.text(ADD_FAILED)).toBeAbsent();
        api.answer(1, {}, 500);
        yield* arrived;
        yield* play.expect(Locator.text(ADD_FAILED)).toExist();
      }),
    );
  });

  test("作成の途中で page を離れても、送った要求を中断しない", async () => {
    await runHoldingSpaHttpClient((api) =>
      Effect.gen(function* () {
        const { play, reopen, submitName } = yield* openAdditionHost(api.layer);
        yield* submitName;
        yield* arrived;
        reopen();
        yield* play.expect(ADDITION_DIALOG).toBeAbsent();
        yield* arrived;
        expect(api.requests.map(({ path, signal }) => [path, signal?.aborted])).toEqual([
          ["/api/account/companies/add", false],
        ]);
      }),
    );
  });
});
