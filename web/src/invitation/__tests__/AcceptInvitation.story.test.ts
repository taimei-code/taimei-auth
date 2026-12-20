import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  AcceptInvitation,
  AcceptInvitationPageEvents,
  AcceptInvitationPageMessage,
  AcceptInvitationPageNoDeps,
} from "../pages/AcceptInvitation";

const REDIRECT_URL = "https://app.taimei-code.com/members";
const TOKEN = "invitation-token";

const openedWith = (invitationToken: string | undefined) =>
  Story.make(AcceptInvitationPageNoDeps, { invitationToken, redirectUrl: REDIRECT_URL });

const failedMessageOf = (model: { readonly phase: { readonly _tag: string } }) =>
  "message" in model.phase && typeof model.phase.message === "string"
    ? model.phase.message
    : undefined;

describe("招待の受諾を開く", () => {
  test("招待のトークンがあれば、開いた時に受諾を 1 回送る", async () => {
    const pending = await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(TOKEN);
        s.expectExact(AcceptInvitation);
        const issued = s.pending.map(({ command }) => command.args);
        s.resolve(AcceptInvitation, AcceptInvitationPageMessage.SucceededAcceptInvitation());
        s.emitted(AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: REDIRECT_URL }));
        return issued;
      }),
    );
    expect(pending).toEqual([{ invitationToken: TOKEN }]);
  });

  test.each([
    undefined,
    "",
  ])("招待のトークンが %p なら、通信せずにトークンが見つからない文言を出す", async (token) => {
    const opened = await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(token);
        s.expectNone();
        return { pending: s.pending, message: failedMessageOf(s.model) };
      }),
    );
    expect(opened).toEqual({ pending: [], message: "招待トークンが見つかりません。" });
  });
});

describe("受諾の結果", () => {
  test("受諾が成功したら、戻り先へ移る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(TOKEN);
        s.resolve(AcceptInvitation, AcceptInvitationPageMessage.SucceededAcceptInvitation());
        s.emitted(AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: REDIRECT_URL }));
      }),
    );
  });

  test.each([
    [
      "EmailMismatch",
      "この招待は別のメールアドレス宛です。招待されたアドレスでログインし直してください。",
    ],
    ["ExpiredOrUsed", "この招待は期限切れか、既に使用されています。"],
    ["NotFound", "招待が見つかりません。"],
    ["Unexpected", "招待の受諾に失敗しました。"],
    [
      "TimedOut",
      "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。",
    ],
  ] as const)("受諾が %s で失敗したら、その文言を出す", async (failure, text) => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(TOKEN);
        s.resolve(
          AcceptInvitation,
          AcceptInvitationPageMessage.FailedAcceptInvitation({ failure }),
        );
        return { message: failedMessageOf(s.model), emitted: s.current.emitted };
      }),
    );
    expect(shown).toEqual({ message: text, emitted: [] });
  });

  test("session が無いか受諾が Unauthorized なら、失敗の文言を出さずにログインを求める", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(TOKEN);
        s.resolve(
          AcceptInvitation,
          AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unauthorized" }),
        );
        const message = failedMessageOf(s.model);
        s.emitted(AcceptInvitationPageEvents.RequiredSignIn());
        return message;
      }),
    );
    expect(shown).toBeUndefined();
  });
});

const KeyedParentMessage = UiSchema.TaggedEnum({
  AcceptedInvitationAcceptInvitationPage: { redirectUrl: Schema.String },
  RequiredSignInAcceptInvitationPage: {},
});

const gatedAcceptances = () => {
  const gates = new Map<string, Deferred.Deferred<void>>();
  const started: string[] = [];
  const gateOf = (token: string) => {
    const existing = gates.get(token);
    if (existing !== undefined) {
      return existing;
    }
    const created = Deferred.makeUnsafe<void>();
    gates.set(token, created);
    return created;
  };
  const GatedAcceptInvitationPage = AcceptInvitationPageNoDeps.pipe(
    Component.provide(
      AcceptInvitation.toLayer(({ invitationToken }) =>
        Effect.gen(function* () {
          started.push(invitationToken);
          yield* Deferred.await(gateOf(invitationToken));
          return AcceptInvitationPageMessage.SucceededAcceptInvitation();
        }),
      ),
    ),
  );
  const KeyedParent = Html.component({
    name: "KeyedAcceptInvitationParent",
    props: Schema.Struct({ invitationToken: Schema.String, redirectUrl: Schema.String }),
    model: Schema.Struct({ redirectedTo: Schema.Array(Schema.String) }),
    message: KeyedParentMessage,
  }).make({
    init: () => ({ redirectedTo: [] }),
    update: {
      AcceptedInvitationAcceptInvitationPage: ($, { redirectUrl }) =>
        $.evolve({ redirectedTo: (urls) => [...urls, redirectUrl] }),
      RequiredSignInAcceptInvitationPage: ($) => $.model,
    },
    view: (h) =>
      GatedAcceptInvitationPage(h, {
        key: h.props.invitationToken,
        props: h.props,
        onEmit: {
          AcceptedInvitation: ({ redirectUrl }) =>
            KeyedParentMessage.AcceptedInvitationAcceptInvitationPage({ redirectUrl }),
          RequiredSignIn: () => KeyedParentMessage.RequiredSignInAcceptInvitationPage(),
        },
      }),
  });
  return {
    KeyedParent,
    started,
    finish: (token: string) => Deferred.succeed(gateOf(token), undefined),
  };
};

describe("二重の結果と古い応答", () => {
  test("受諾の成功が二重に届いても、戻り先へ移るのは 1 回だけ", async () => {
    const emittedAfterSecond = await runScoped(
      Effect.gen(function* () {
        const s = yield* openedWith(TOKEN);
        s.resolve(AcceptInvitation, AcceptInvitationPageMessage.SucceededAcceptInvitation());
        s.emitted(AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: REDIRECT_URL }));
        s.send(AcceptInvitationPageMessage.SucceededAcceptInvitation());
        return s.current.emitted;
      }),
    );
    expect(emittedAfterSecond).toEqual([]);
  });

  test("古い画面の結果は、今の画面を変えない", async () => {
    const { KeyedParent, started, finish } = gatedAcceptances();
    const seen = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(KeyedParent, {
          invitationToken: "token-1",
          redirectUrl: "https://app.taimei-code.com/a",
        });
        play.root.setProps({
          invitationToken: "token-2",
          redirectUrl: "https://app.taimei-code.com/b",
        });
        yield* play.expect(HtmlLocator.role("status")).toExist();
        const startedBeforeLateResult = [...started];
        yield* finish("token-1");
        yield* play.expect(HtmlLocator.role("status")).toExist();
        const redirectedAfterLateResult = play.root.model()?.redirectedTo;
        yield* finish("token-2");
        yield* play.expect(HtmlLocator.role("status")).toExist();
        return {
          startedBeforeLateResult,
          redirectedAfterLateResult,
          redirectedAfterCurrentResult: play.root.model()?.redirectedTo,
        };
      }),
    );
    expect(seen).toEqual({
      startedBeforeLateResult: ["token-1", "token-2"],
      redirectedAfterLateResult: [],
      redirectedAfterCurrentResult: ["https://app.taimei-code.com/b"],
    });
  });
});
