import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { Locator, Story } from "effect/ui/testing";

import { CompanyMemberships } from "../../account/current-company";
import { CompanySettingsPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { advanceClock, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { ENABLED } from "../../shared/__tests__/enabled";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import {
  CompanySettingsMessage,
  CompanySettingsNoDeps,
  UpdateCompany,
} from "../pages/CompanySettings";
import {
  MEMBERSHIPS_OF_BOTH,
  OWNED_COMPANY,
  DELETE_OF_A,
  deletedCompany,
  UPDATE_OF_A,
  updatedCompany,
} from "./companies-play";
import {
  CONFIRM_DELETION,
  confirmDeletion,
  DELETION_DIALOG,
  runCompanySettingsPage,
  SAVE,
  TIMED_OUT,
} from "./company-settings-play";

const submitted = CompanySettingsMessage.SubmittedCompanyForm();
const updatedName = (value: string) => CompanySettingsMessage.UpdatedName({ value });
const selectedPersonal = CompanySettingsMessage.SelectedOrgCode({ orgCode: "PERSONAL" });
const succeeded = CompanySettingsMessage.SucceededUpdateCompany();
const failed = (
  failure: Parameters<typeof CompanySettingsMessage.FailedUpdateCompany>[0]["failure"],
) => CompanySettingsMessage.FailedUpdateCompany({ failure });

const UPDATED = CompanySettingsPageEvents.UpdatedCompanyState({
  texts: {
    maybeDoneText: Option.some("事業所情報を更新しました。"),
    actionText: "事業所情報を更新しました",
  },
});
const notifiedError = (text: string) => CompanySettingsPageEvents.Notified({ tone: "Error", text });

const updateRequest = (changed: Readonly<{ name?: string; orgCode?: "PERSONAL" }>) =>
  UpdateCompany.make({
    companyId: OWNED_COMPANY.companyId,
    name: OWNED_COMPANY.companyName,
    orgCode: OWNED_COMPANY.orgCode,
    ...changed,
  });

const settingsStory = (companyMemberships: CompanyMemberships) =>
  Effect.map(Story.make(CompanySettingsNoDeps, { companyMemberships }), (s) =>
    s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
  );

type SettingsStory = Effect.Success<ReturnType<typeof settingsStory>>;

const story = (
  body: (s: SettingsStory) => void,
  companyMemberships: CompanyMemberships = MEMBERSHIPS_OF_BOTH,
) => runScoped(Effect.map(settingsStory(companyMemberships), body));

const saving = (s: SettingsStory) => s.send(submitted).expectExact(UpdateCompany);

const eventsAfterDeletionAnswers = (answer: () => Response) =>
  runCompanySettingsPage((opened) =>
    Effect.gen(function* () {
      opened.api.answerWith(DELETE_OF_A, answer);
      yield* confirmDeletion(opened);
      yield* opened.play.expect(SAVE).toExist();
      return opened.play.root.emitted;
    }),
  );

describe("事業所の設定を開く", () => {
  test("現在の事業所の OWNER でなければ編集できない", async () => {
    const adminOfA = { ...OWNED_COMPANY, role: "ADMIN" } as const;
    for (const state of [
      CompanyMemberships.Current({ current: adminOfA, memberships: [adminOfA] }),
      CompanyMemberships.NoCompany(),
    ]) {
      await story((s) => {
        s.send(updatedName("事業所A2")).send(submitted).expectExact();
        expect(s.model.save._tag).toBe("Idle");
      }, state);
    }
  });
});

describe("事業所の名前と事業形態の保存", () => {
  test("保存の二重の submit は更新を 1 回だけ送り、名前の前後の空白を除く", async () => {
    await story((s) => {
      s.send(updatedName("  事業所A2 "))
        .send(submitted)
        .expectExact(updateRequest({ name: "事業所A2" }))
        .keepPending(UpdateCompany)
        .send(submitted)
        .expectExact(UpdateCompany)
        .resolve(UpdateCompany, succeeded)
        .emitted(UPDATED);
    });
  });

  test("事業形態を変えて保存すると、選んだ事業形態を送る", async () => {
    await story((s) => {
      s.send(selectedPersonal)
        .send(submitted)
        .expectExact(updateRequest({ orgCode: "PERSONAL" }))
        .resolve(UpdateCompany, succeeded)
        .emitted(UPDATED);
    });
  });

  test("保存の送信中に届いた入力と選択は捨てる", async () => {
    await story((s) => {
      saving(s).keepPending(UpdateCompany);
      const submitting = s.model;
      s.send(updatedName("別の名前")).send(selectedPersonal);
      expect(s.model).toEqual(submitting);
      s.resolve(UpdateCompany, succeeded).emitted(UPDATED);
    });
  });

  test("空白だけの名前は送らず、事業所名の欄へ focus する", async () => {
    await story((s) => {
      s.send(updatedName("   "))
        .send(submitted)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
    });
  });

  test("保存の成功で事業所の状態の読み直しを頼む", async () => {
    await story((s) => {
      saving(s).resolve(UpdateCompany, succeeded).emitted(UPDATED);
    });
  });

  test("権限が無いと拒まれたら、その文言を通知する", async () => {
    await story((s) => {
      saving(s)
        .resolve(UpdateCompany, failed("Forbidden"))
        .emitted(notifiedError("編集する権限がありません。"));
    });
  });

  test("古い画面の保存の結果は通知しない", async () => {
    await runCompanySettingsPage(({ play, api, reopen }) =>
      Effect.gen(function* () {
        const held = api.hold(UPDATE_OF_A);
        yield* play.click(SAVE);
        yield* arrived;
        yield* reopen;
        held[0]?.(updatedCompany());
        yield* arrived;
        yield* play.expect(SAVE).toHaveAttributes(ENABLED);
        expect(play.root.emitted).toEqual([]);
        expect(api.countOf(UPDATE_OF_A)).toBe(1);
      }),
    );
  });

  test("送信中でない時に届いた保存の結果は、状態を変えず、何も頼まない", async () => {
    await story((s) => {
      const idle = s.model;
      s.send(succeeded).send(failed("Forbidden")).send(failed("Unauthorized")).expectExact();
      expect(s.model).toEqual(idle);
      expect(s.current.emitted).toEqual([]);
    });
  });

  test("事業所の切り替えか読み直しの途中は保存を送らず、空白だけの名前の文言は出す", async () => {
    await story((s) => {
      s.shared(PageOperations, { isCompanyChanging: true, isPageOperating: false });
      const before = s.model;
      s.send(submitted).expectExact();
      expect(s.model).toEqual(before);
      s.send(updatedName(""))
        .send(submitted)
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(s.model.showsRequiredErrors).toBe(true);
    });
  });
});

describe("事業所の削除", () => {
  test("削除の二重の確定は削除を 1 回だけ送り、成功で削除した事業所の名前を知らせる", async () => {
    await runCompanySettingsPage((opened) =>
      Effect.gen(function* () {
        const { play, api } = opened;
        const held = api.hold(DELETE_OF_A);
        yield* confirmDeletion(opened);
        yield* play.click(CONFIRM_DELETION);
        yield* play.expectIgnored();
        expect(api.countOf(DELETE_OF_A)).toBe(1);
        held[0]?.(deletedCompany());
        yield* arrived;
        yield* play.expect(DELETION_DIALOG).toBeAbsent();
        expect(play.root.emitted).toEqual([
          CompanySettingsPageEvents.DeletedCompany({ companyName: OWNED_COMPANY.companyName }),
        ]);
      }),
    );
  });

  test("削除が拒まれたら、権限の文言を通知する", async () => {
    expect(await eventsAfterDeletionAnswers(() => refused(403, "Forbidden"))).toEqual([
      notifiedError("この事業所を削除する権限がないか、既に削除されています。"),
    ]);
  });
});

describe("session の切れた操作", () => {
  test("保存と削除が Unauthorized を受けると、ログインを求める", async () => {
    const requiredSignIn = CompanySettingsPageEvents.RequiredSignIn();
    await story((s) => {
      saving(s).resolve(UpdateCompany, failed("Unauthorized")).emitted(requiredSignIn);
    });
    expect(await eventsAfterDeletionAnswers(() => refused(401, "Unauthorized"))).toEqual([
      requiredSignIn,
    ]);
  });
});

describe("保存と削除の想定外の失敗", () => {
  test.each([
    ["NotFound"],
    ["Unexpected"],
  ] as const)("保存が %s で失敗すると、更新に失敗した旨を通知する", async (failure) => {
    await story((s) => {
      saving(s)
        .resolve(UpdateCompany, failed(failure))
        .emitted(notifiedError("更新に失敗しました。"));
    });
  });

  test.each([
    ["LastOwner", () => refused(409, "LastOwner")],
    ["Unexpected", () => new Response(null, { status: 500 })],
  ] as const)("削除が %s で失敗すると、dialog を閉じて削除に失敗した旨を通知する", async (_failure, answer) => {
    await runCompanySettingsPage((opened) =>
      Effect.gen(function* () {
        opened.api.answerWith(DELETE_OF_A, answer);
        yield* confirmDeletion(opened);
        yield* opened.play.expect(DELETION_DIALOG).toBeAbsent();
        expect(opened.play.root.emitted).toEqual([notifiedError("事業所の削除に失敗しました。")]);
      }),
    );
  });

  test("保存と削除が時間切れで失敗すると、済んだか確かめられなかった旨を通知する", async () => {
    await story((s) => {
      saving(s).resolve(UpdateCompany, failed("TimedOut")).emitted(notifiedError(TIMED_OUT));
    });
    await runCompanySettingsPage((opened) =>
      Effect.gen(function* () {
        opened.api.hold(DELETE_OF_A);
        yield* confirmDeletion(opened);
        yield* advanceClock(SPA_RESPONSE_LIMIT);
        yield* opened.play.expect(DELETION_DIALOG).toBeAbsent();
        expect(opened.play.root.emitted).toEqual([notifiedError(TIMED_OUT)]);
      }),
    );
  });

  test("最後の事業所を削除した後は、削除の途中のまま画面を変えない", async () => {
    await runCompanySettingsPage((opened) =>
      Effect.gen(function* () {
        opened.api.answerWith(DELETE_OF_A, () => deletedCompany(true));
        yield* confirmDeletion(opened);
        yield* opened.play.expect(CONFIRM_DELETION).toHaveAttribute("aria-disabled", "true");
        yield* opened.play
          .expect(Locator.inside(CONFIRM_DELETION, Locator.className("animate-spin")))
          .toExist();
        expect(opened.play.root.emitted).toEqual([]);
      }),
    );
  });
});
