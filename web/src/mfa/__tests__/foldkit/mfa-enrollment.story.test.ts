import { describe, expect, test } from "bun:test";
import { Effect, Redacted } from "effect";
import { given, message, model, story } from "foldkit/story";

import * as CopyResult from "../../foldkit/copy-result";
import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { fetchStub, spaHttpClientOver } from "../../../shared/__tests__/replying-spa-http-client";
import { pageRequestOf } from "../../../shared/page-request";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import type { SpaHttpClient } from "../../../shared/spa-http-client";
import {
  ActivateMfa,
  DrawQrCode,
  EnrollMfa,
  init,
  Message,
  type Model,
  OutMessage,
  update,
} from "../../foldkit/mfa-enrollment";
import { MFA_TITLE_ID } from "../../mfa-title-id";

const ENROLLMENT = {
  enrollmentId: "enrollment-1",
  totpUri: Redacted.make("otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP"),
  recoveryCodes: Redacted.make(["aaaaa-11111", "bbbbb-22222"]),
};

const VISIT = 1;
const FIRST_COPY_AT = 1000;
const SECOND_COPY_AT = 2000;

const copyMessage = (copy: CopyResult.Message) => Message.GotCopyResultMessage({ message: copy });

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const copyResultOnScan = (current: Model): string =>
  current.step._tag === "Scan" ? current.step.copy._tag : `not on Scan: ${current.step._tag}`;

const copiedOnScan = (): Model =>
  send(
    init(VISIT),
    Message.ClickedEnable(),
    Message.SucceededEnrollMfa({ visit: VISIT, requestNumber: 1, enrollment: ENROLLMENT }),
    copyMessage(CopyResult.Message.ClickedCopy({ text: Redacted.make("JBSWY3DPEHPK3PXP") })),
    copyMessage(CopyResult.Message.SucceededCopyText({ shownAt: FIRST_COPY_AT })),
  );

describe("MFA の有効化の dialog のコピーの結果", () => {
  test("QR の段階でコピーした後に次へと戻るを押すと、コピーの結果は出ていない", () => {
    story(
      update,
      given(copiedOnScan()),
      model((current) => {
        expect(copyResultOnScan(current)).toBe("Copied");
      }),
      message(Message.ClickedNext()),
      message(Message.ClickedBack()),
      model((current) => {
        expect(copyResultOnScan(current)).toBe("Idle");
      }),
    );
  });

  test("戻った後にもう一度コピーすると、前のコピーの待ちは新しい結果を消さない", () => {
    story(
      update,
      given(
        send(
          copiedOnScan(),
          Message.ClickedNext(),
          Message.ClickedBack(),
          copyMessage(CopyResult.Message.SucceededCopyText({ shownAt: SECOND_COPY_AT })),
        ),
      ),
      message(
        copyMessage(
          CopyResult.Message.CompletedWaitBeforeHidingCopyResult({ shownAt: FIRST_COPY_AT }),
        ),
      ),
      model((current) => {
        expect(copyResultOnScan(current)).toBe("Copied");
      }),
      message(
        copyMessage(
          CopyResult.Message.CompletedWaitBeforeHidingCopyResult({ shownAt: SECOND_COPY_AT }),
        ),
      ),
      model((current) => {
        expect(copyResultOnScan(current)).toBe("Idle");
      }),
    );
  });
});

describe("MFA を有効にした後の報告", () => {
  const submitted = (): Model =>
    send(
      init(VISIT),
      Message.ClickedEnable(),
      Message.SucceededEnrollMfa({ visit: VISIT, requestNumber: 1, enrollment: ENROLLMENT }),
      Message.ClickedNext(),
      Message.UpdatedCode({ value: "123456" }),
      Message.SubmittedCode(),
    );

  test("dialog が見えている間に有効化が通ると、リカバリーコードを出し、閉じ終わるまで報告しない", () => {
    const activated = update(submitted(), Message.SucceededActivateMfa(pageRequestOf(submitted())));
    expect(activated.model.step._tag).toBe("RecoveryCodes");
    expect(activated.outMessage).toBeUndefined();
  });

  test("リカバリーコードを出している dialog の要素が無くなると、有効にしたことをそこで報告する", () => {
    const showingCodes = send(
      submitted(),
      Message.SucceededActivateMfa(pageRequestOf(submitted())),
    );
    const unmounted = update(
      showingCodes,
      Message.GotDialogMessage({ message: Dialog.Message.Unmounted() }),
    );
    expect(unmounted.outMessage).toEqual(OutMessage.ClosedAfterEnabling());
    expect(unmounted.model.step._tag).toBe("Starting");
  });

  test("有効化の途中で dialog の要素が無くなっていた時は、有効にしたことをその場で報告する", () => {
    const unmounted = send(
      submitted(),
      Message.GotDialogMessage({ message: Dialog.Message.Unmounted() }),
    );
    const activated = update(unmounted, Message.SucceededActivateMfa(pageRequestOf(unmounted)));
    expect(activated.outMessage).toEqual(OutMessage.ClosedAfterEnabling());
    expect(activated.model.step._tag).toBe("Starting");
  });
});

describe("再認証が要る時の導き", () => {
  test("登録が再認証を求めると、文言を出さずにログインし直しへ導く", () => {
    const opened = send(init(VISIT), Message.ClickedEnable());
    const failed = update(
      opened,
      Message.FailedEnrollMfa({ ...pageRequestOf(opened), failure: "ReauthenticationRequired" }),
    );
    expect(failed.outMessage).toEqual(OutMessage.RequiredReauthentication());
    expect(failed.model.step._tag).toBe("Starting");
  });

  test("有効化が再認証を求めると、登録内容を残したままログインし直しへ導く", () => {
    const submitted = send(
      init(VISIT),
      Message.ClickedEnable(),
      Message.SucceededEnrollMfa({ visit: VISIT, requestNumber: 1, enrollment: ENROLLMENT }),
      Message.ClickedNext(),
      Message.UpdatedCode({ value: "123456" }),
      Message.SubmittedCode(),
    );
    const failed = update(
      submitted,
      Message.FailedActivateMfa({
        ...pageRequestOf(submitted),
        failure: "ReauthenticationRequired",
      }),
    );
    expect(failed.outMessage).toEqual(OutMessage.RequiredReauthentication());
    expect(failed.model.maybeResumableEnrollment._tag).toBe("Some");
  });
});

type Commands = NonNullable<ReturnType<typeof update>["commands"]>;

const answeringApi = (body: unknown) => {
  const sentBodies: Array<string> = [];
  const layer = spaHttpClientOver(
    fetchStub(async (_input, init) => {
      sentBodies.push(await new Response(init?.body).text());
      return Response.json(body);
    }),
  );
  return { layer, sentBodies };
};

const repliesOf = (
  commands: Commands | undefined,
  layer: ReturnType<typeof spaHttpClientOver>,
): Promise<ReadonlyArray<Message>> =>
  Effect.runPromise(
    Effect.forEach(
      commands ?? [],
      (command: { effect: Effect.Effect<Message, never, SpaHttpClient> }) => command.effect,
    ).pipe(Effect.provide(layer)),
  );

const named = (commands: Commands | undefined, name: string): Commands =>
  (commands ?? []).filter((command) => command.name === name);

const focusedBy = async (commands: Commands | undefined): Promise<ReadonlyArray<string>> => {
  const focused: Array<string> = [];
  class StubElement {
    selector = "";
    focus() {
      focused.push(this.selector);
    }
    hasAttribute() {
      return true;
    }
    setAttribute() {}
  }
  class StubDialogElement {}
  const stubs = {
    HTMLElement: StubElement,
    HTMLDialogElement: StubDialogElement,
    requestAnimationFrame: (callback: () => void) => queueMicrotask(callback),
    document: {
      querySelector: (selector: string) => Object.assign(new StubElement(), { selector }),
    },
  };
  const originals = Object.keys(stubs).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  Object.assign(globalThis, stubs);
  try {
    await repliesOf(commands, answeringApi({}).layer);
  } finally {
    for (const [key, original] of originals) {
      if (original === undefined) {
        Reflect.deleteProperty(globalThis, key);
      } else {
        Object.defineProperty(globalThis, key, original);
      }
    }
  }
  return focused;
};

const opened = (): Model => send(init(VISIT), Message.ClickedEnable());

const scanning = (): Model =>
  send(
    opened(),
    Message.SucceededEnrollMfa({ visit: VISIT, requestNumber: 1, enrollment: ENROLLMENT }),
  );

const verifying = (): Model => send(scanning(), Message.ClickedNext());

const submitting = (): Model =>
  send(verifying(), Message.UpdatedCode({ value: "123456" }), Message.SubmittedCode());

const failedActivation = (failure: "InvalidCode" | "EnrollmentChanged") => {
  const current = submitting();
  return update(current, Message.FailedActivateMfa({ ...pageRequestOf(current), failure }));
};

const closeByUser = (current: Model): Model =>
  send(
    current,
    Message.GotDialogMessage({ message: Dialog.Message.RequestedClose() }),
    ...FIRST_DIALOG_CLOSING_MESSAGES.map((message) => Message.GotDialogMessage({ message })),
  );

const codeOf = (current: Model): string =>
  current.step._tag === "Verify" ? current.step.code : `not on Verify: ${current.step._tag}`;

describe("MFA の有効化の API との受け渡し", () => {
  test("登録の応答の secret とリカバリーコードを出し、有効化には整えた確認コードと登録の id を送る", async () => {
    const enrolling = update(init(VISIT), Message.ClickedEnable());
    const enrollApi = answeringApi({
      enrollment_id: "enrollment-9",
      totp_uri: "otpauth://totp/taimei:me?secret=ABCDABCDABCDABCD",
      recovery_codes: ["ccccc-33333", "ddddd-44444"],
    });
    const enrolled = send(
      enrolling.model,
      ...(await repliesOf(named(enrolling.commands, EnrollMfa.name), enrollApi.layer)),
    );
    expect(enrolled.step._tag).toBe("Scan");

    const sent = update(
      send(enrolled, Message.ClickedNext(), Message.UpdatedCode({ value: " １２３-４５６ " })),
      Message.SubmittedCode(),
    );
    const activateApi = answeringApi({ ok: true });
    const activated = send(
      sent.model,
      ...(await repliesOf(named(sent.commands, ActivateMfa.name), activateApi.layer)),
    );

    expect(activateApi.sentBodies.map((body): unknown => JSON.parse(body))).toEqual([
      { code: "123456", enrollment_id: "enrollment-9" },
    ]);
    expect(
      activated.step._tag === "RecoveryCodes"
        ? Redacted.value(activated.step.recoveryCodes)
        : activated.step._tag,
    ).toEqual(["ccccc-33333", "ddddd-44444"]);
  });

  const drawnFrom = async (totpUri: string) => {
    const enrolling = opened();
    const answered = update(
      enrolling,
      Message.SucceededEnrollMfa({
        visit: VISIT,
        requestNumber: 1,
        enrollment: { ...ENROLLMENT, totpUri: Redacted.make(totpUri) },
      }),
    );
    return send(
      answered.model,
      ...(await repliesOf(named(answered.commands, DrawQrCode.name), answeringApi({}).layer)),
    ).qrCode;
  };

  test("QR コードは、登録の応答の totp_uri を幅 192 px の画像にしたものになる", async () => {
    const totpUri = Redacted.value(ENROLLMENT.totpUri);
    const { toDataURL } = await import("qrcode");
    const drawn = await drawnFrom(totpUri);
    expect(drawn._tag === "Drawn" ? Redacted.value(drawn.dataUrl) : drawn._tag).toBe(
      await toDataURL(totpUri, { width: 192, margin: 1 }),
    );
  });

  test("totp_uri が QR コードに収まらない時は、QR コードを表示できない状態になる", async () => {
    const drawn = await drawnFrom(`otpauth://totp/me?secret=${"A".repeat(10_000)}`);
    expect(drawn._tag).toBe("Unavailable");
  });
});

describe("MFA の有効化の確認コードの入力", () => {
  test("整えると空になるコードは送らず、入力を促す文言を出して確認コードの欄へ focus を移す", async () => {
    const result = update(
      send(verifying(), Message.UpdatedCode({ value: " - " })),
      Message.SubmittedCode(),
    );
    expect(named(result.commands, ActivateMfa.name)).toEqual([]);
    expect(result.model.step._tag === "Verify" ? result.model.step.submission : null).toEqual({
      _tag: "Rejected",
      message: "確認コードを入力してください。",
    });
    expect(await focusedBy(result.commands)).toEqual(["#mfa-enroll-code"]);
  });

  test("有効化に失敗すると、確認コードの欄へ focus を移す", async () => {
    expect(await focusedBy(failedActivation("InvalidCode").commands)).toEqual(["#mfa-enroll-code"]);
  });

  test("有効化を送っている間は、戻る操作も入力の変更も受け付けない", () => {
    const current = send(
      submitting(),
      Message.ClickedBack(),
      Message.UpdatedCode({ value: "000000" }),
    );
    expect(codeOf(current)).toBe("123456");
  });

  test("次へ進むたびに、確認コードの欄は空から始まる", () => {
    const again = send(
      verifying(),
      Message.UpdatedCode({ value: "123456" }),
      Message.ClickedBack(),
      Message.ClickedNext(),
    );
    expect(codeOf(again)).toBe("");
  });
});

describe("MFA の有効化の dialog を閉じる・開き直す", () => {
  const isOpenAfterCloseRequest = (current: Model): boolean =>
    send(current, Message.GotDialogMessage({ message: Dialog.Message.RequestedClose() })).dialog
      .isOpen;

  test("登録の応答を待つ間と有効化を送っている間は、dialog を閉じられない", () => {
    expect(isOpenAfterCloseRequest(opened())).toBe(true);
    expect(isOpenAfterCloseRequest(submitting())).toBe(true);
    expect(isOpenAfterCloseRequest(verifying())).toBe(false);
  });

  test("確認コードが違って閉じた後は、開き直すと同じ登録の QR の段階から続き、登録をやり直さない", () => {
    const reopened = update(
      closeByUser(failedActivation("InvalidCode").model),
      Message.ClickedEnable(),
    );
    expect(reopened.model.step._tag).toBe("Scan");
    expect(named(reopened.commands, EnrollMfa.name)).toEqual([]);
  });

  test("登録情報が更新された失敗の後は、戻ると前の QR の段階が出て、開き直すと登録をやり直す", () => {
    const failed = failedActivation("EnrollmentChanged").model;
    expect(send(failed, Message.ClickedBack()).step._tag).toBe("Scan");
    const reopened = update(closeByUser(failed), Message.ClickedEnable());
    expect(reopened.model.step._tag).toBe("Starting");
    expect(named(reopened.commands, EnrollMfa.name)).toHaveLength(1);
  });

  test("「控えたので閉じる」で閉じ終わると、有効にしたことを伝え、リカバリーコードを手放し、MFA の見出しへ focus を移す", async () => {
    let current = send(submitting(), Message.SucceededActivateMfa(pageRequestOf(submitting())));
    const commands: Array<Commands[number]> = [];
    const outMessages: Array<OutMessage> = [];
    for (const message of [
      Message.ClickedCloseAfterSavingCodes(),
      ...FIRST_DIALOG_CLOSING_MESSAGES.map((each) => Message.GotDialogMessage({ message: each })),
    ]) {
      const result = update(current, message);
      current = result.model;
      commands.push(...(result.commands ?? []));
      if (result.outMessage !== undefined) {
        outMessages.push(result.outMessage);
      }
    }
    expect(outMessages).toEqual([OutMessage.ClosedAfterEnabling()]);
    expect(current.step._tag).toBe("Starting");
    expect(await focusedBy(named(commands, Dialog.CloseDialog.name))).toEqual([`#${MFA_TITLE_ID}`]);
  });
});

describe("ログインが切れた時の導き", () => {
  test("登録と有効化がログインを求めると、ログイン画面へ導く", () => {
    const enrolling = opened();
    expect(
      update(
        enrolling,
        Message.FailedEnrollMfa({ ...pageRequestOf(enrolling), failure: "Unauthorized" }),
      ).outMessage,
    ).toEqual(OutMessage.RequiredSignIn());
    const activating = submitting();
    expect(
      update(
        activating,
        Message.FailedActivateMfa({ ...pageRequestOf(activating), failure: "Unauthorized" }),
      ).outMessage,
    ).toEqual(OutMessage.RequiredSignIn());
  });
});
