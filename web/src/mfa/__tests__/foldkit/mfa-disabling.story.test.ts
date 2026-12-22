import { describe, expect, test } from "bun:test";
import { Effect } from "effect";

import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { fetchStub, spaHttpClientOver } from "../../../shared/__tests__/replying-spa-http-client";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { pageRequestOf } from "../../../shared/page-request";
import type { SpaHttpClient } from "../../../shared/spa-http-client";
import {
  DisableMfa,
  init,
  Message,
  type Model,
  OutMessage,
  update,
} from "../../foldkit/mfa-disabling";
import { MFA_TITLE_ID } from "../../mfa-title-id";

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

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const opened = (): Model => send(init(1), Message.ClickedDisable());

const submitted = (...before: ReadonlyArray<Message>) =>
  update(send(opened(), ...before), Message.SubmittedCode());

const submitting = (): Model => submitted(Message.UpdatedCode({ value: "123456" })).model;

const draftOf = (current: Model) =>
  current.confirmation.phase._tag === "Closed" ? null : current.confirmation.phase.draft;

const sentBodiesOf = async (...before: ReadonlyArray<Message>): Promise<ReadonlyArray<unknown>> => {
  const api = answeringApi({ ok: true });
  await repliesOf(named(submitted(...before).commands, DisableMfa.name), api.layer);
  return api.sentBodies.map((body): unknown => JSON.parse(body));
};

describe("MFA の無効化のコードの入力", () => {
  test("確認コードは、全角と空白とハイフンを除いて送る", async () => {
    expect(await sentBodiesOf(Message.UpdatedCode({ value: " １２３-４５６ " }))).toEqual([
      { code: "123456", kind: "totp" },
    ]);
  });

  test("リカバリーコードに切り替えて送ると、ハイフンを整えたリカバリーコードとして送る", async () => {
    expect(
      await sentBodiesOf(
        Message.ClickedToggleCodeKind(),
        Message.UpdatedCode({ value: " abcde－12345 " }),
      ),
    ).toEqual([{ code: "abcde-12345", kind: "recovery_code" }]);
  });

  for (const [name, before, message] of [
    ["確認コード", [], "確認コードを入力してください。"],
    ["リカバリーコード", [Message.ClickedToggleCodeKind()], "リカバリーコードを入力してください。"],
  ] as const) {
    test(`${name}が空のまま送ると、送らずに入力を促す文言を出して欄へ focus を移す`, async () => {
      const result = submitted(...before);
      expect(named(result.commands, DisableMfa.name)).toEqual([]);
      expect(draftOf(result.model)?.maybeRejection).toMatchObject({ value: message });
      expect(await focusedBy(result.commands)).toEqual(["#mfa-disable-code"]);
    });
  }

  test("無効化に失敗すると、コードの欄へ focus を移す", async () => {
    const current = submitting();
    const failed = update(
      current,
      Message.FailedDisableMfa({ ...pageRequestOf(current), failure: "InvalidCode" }),
    );
    expect(await focusedBy(failed.commands)).toEqual(["#mfa-disable-code"]);
  });

  test("無効化を送っている間は、切り替えもキャンセルも受け付けない", () => {
    const current = send(submitting(), Message.ClickedToggleCodeKind(), Message.ClickedCancel());
    expect(draftOf(current)).toMatchObject({ kind: "totp", code: "123456" });
    expect(current.confirmation.dialog.isOpen).toBe(true);
  });
});

describe("MFA の無効化が通った時", () => {
  test("dialog を閉じ、無効にしたことを伝えて、MFA の見出しへ focus を移す", async () => {
    const sent = submitted(Message.UpdatedCode({ value: "123456" }));
    const replies = await repliesOf(
      named(sent.commands, DisableMfa.name),
      answeringApi({ ok: true }).layer,
    );
    let current = sent.model;
    const commands: Array<Commands[number]> = [];
    const outMessages: Array<OutMessage> = [];
    for (const message of [
      ...replies,
      ...FIRST_DIALOG_CLOSING_MESSAGES.map((each) => Message.GotDialogMessage({ message: each })),
    ]) {
      const result = update(current, message);
      current = result.model;
      commands.push(...(result.commands ?? []));
      if (result.outMessage !== undefined) {
        outMessages.push(result.outMessage);
      }
    }
    expect(outMessages).toEqual([OutMessage.Disabled()]);
    expect(current.confirmation.phase._tag).toBe("Closed");
    expect(await focusedBy(named(commands, Dialog.CloseDialog.name))).toEqual([`#${MFA_TITLE_ID}`]);
  });
});
