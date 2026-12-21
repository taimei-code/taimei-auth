import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { NoticeToast, NoticeTone, noticeOf, noticeToastView } from "../ui/toast-view";
import { advanceClock, runOnTestHost } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ Notified: { tone: NoticeTone, text: Schema.String } });

const SUCCESS_TEXT = "保存しました";
const ERROR_TEXT = "失敗しました";

const Notifier = Html.component({
  name: "Notifier",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: {
    Notified: ($, { tone, text }) =>
      $.send(NoticeToast, { _tag: "RequestedAdd", toast: noticeOf(tone, text) }),
  },
  view: (h) =>
    h.div.children(
      h.button
        .on("click", ProbeMessage.Notified({ tone: "Success", text: SUCCESS_TEXT }))
        .children("成功を通知"),
      h.button
        .on("click", ProbeMessage.Notified({ tone: "Error", text: ERROR_TEXT }))
        .children("失敗を通知"),
    ),
});

const ToastPage = Html.component({
  name: "ToastPage",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) => noticeToastView(h, Notifier(h, {})),
});

const notifySuccess = HtmlLocator.role("button", { name: "成功を通知" });
const notifyError = HtmlLocator.role("button", { name: "失敗を通知" });
const successToast = HtmlLocator.role("dialog", { name: SUCCESS_TEXT });
const errorToast = HtmlLocator.role("alertdialog", { name: ERROR_TEXT });
const dismiss = (toast: Locator.Locator) =>
  Locator.inside(toast, HtmlLocator.role("button", { name: "閉じる" }));

const ENTRY_CLASS_TOKENS = [
  "bg-background",
  "border",
  "flex",
  "gap-3",
  "items-start",
  "max-w-[calc(100vw-2rem)]",
  "p-4",
  "rounded-md",
  "shadow-lg",
  "text-sm",
  "w-80",
];

const ERROR_CLASS_TOKENS = ["bg-destructive/10", "border-destructive/40", "text-destructive"];

const classTokensOf = (node: Locator.Node): ReadonlyArray<string> =>
  [...new Set((node.attrs?.["class"] ?? "").split(" ").filter((token) => token !== ""))].sort();

describe("noticeOf", () => {
  test("tone と text から同じ id を決め、tone を type に、tone ごとの時間を timeout に、失敗だけ priority の high に入れる", () => {
    expect(noticeOf("Success", SUCCESS_TEXT)).toEqual({
      id: `notice-Success-${encodeURIComponent(SUCCESS_TEXT)}`,
      title: SUCCESS_TEXT,
      type: "Success",
      timeout: 4000,
      priority: "low",
    });
    expect(noticeOf("Error", ERROR_TEXT)).toEqual({
      id: `notice-Error-${encodeURIComponent(ERROR_TEXT)}`,
      title: ERROR_TEXT,
      type: "Error",
      timeout: 10000,
      priority: "high",
    });
  });

  test("孤立した surrogate を含む text でも投げず、置換文字にした text の id を作る", () => {
    expect(noticeOf("Error", "a\ud800b").id).toBe(noticeOf("Error", "a\ufffdb").id);
    expect(noticeOf("Error", "a\ud800b").title).toBe("a\ud800b");
  });

  test("同じ text でも tone が違えば別の id になる", () => {
    expect(noticeOf("Success", "同じ").id).not.toBe(noticeOf("Error", "同じ").id);
  });
});

describe("noticeToastView", () => {
  test("通知が無い間は、aria-label が「通知」の領域を右下に置き、子を同じ所に描く", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        const region = HtmlLocator.role("region", { name: "通知" });
        yield* play.expect(region).toHaveAttributes({
          "aria-live": "polite",
          class:
            "z-[100] flex flex-col gap-2 p-4 inset-auto bottom-0 right-0 m-0 border-0 bg-transparent overflow-visible",
        });
        yield* play.expect(notifySuccess).toExist();
        yield* play.expect(Locator.attr("data-toast-root")).toBeAbsent();
      }),
    );
  });

  test("子と通知の領域を包む div は contents で、子の layout に箱を足さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.expect(Locator.className("contents")).toHaveCount(1);
      }),
    );
  });

  test("成功の通知は、旧い形と同じ class で本文と閉じる button を描く", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifySuccess);
        yield* play.expect(successToast).toHaveAttribute("data-type", "Success");
        expect(classTokensOf(play.root.get(successToast))).toEqual(ENTRY_CLASS_TOKENS);
        yield* play.expect(Locator.inside(successToast, Locator.tag("p"))).toHaveText(SUCCESS_TEXT);
        yield* play
          .expect(Locator.inside(successToast, Locator.tag("p")))
          .toHaveAttribute("class", "flex-1");
        yield* play
          .expect(dismiss(successToast))
          .toHaveAttribute(
            "class",
            "shrink-0 rounded-sm opacity-70 hover:opacity-100 active:opacity-50",
          );
        yield* play
          .expect(Locator.inside(dismiss(successToast), Locator.className("sr-only")))
          .toHaveText("閉じる");
        yield* play
          .expect(Locator.inside(dismiss(successToast), Locator.tag("svg")))
          .toHaveAttribute("aria-hidden", "true");
      }),
    );
  });

  test("失敗の通知は、成功の class に destructive の class を足す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifyError);
        yield* play.expect(errorToast).toHaveAttribute("data-type", "Error");
        expect(classTokensOf(play.root.get(errorToast))).toEqual(
          [...ENTRY_CLASS_TOKENS, ...ERROR_CLASS_TOKENS].toSorted(),
        );
      }),
    );
  });

  test("成功の通知は 4 秒の手前では残り、4 秒で閉じ始める", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifySuccess);
        yield* advanceClock("3999 millis");
        yield* play.expect(successToast).toHaveAttribute("data-ending-style", false);
        yield* advanceClock("1 millis");
        yield* play.expect(successToast).toHaveAttribute("data-ending-style", "");
      }),
    );
  });

  test("失敗の通知は 4 秒では残り、10 秒の手前でも残り、10 秒で閉じ始める", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifyError);
        yield* advanceClock("4 seconds");
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", false);
        yield* advanceClock("5999 millis");
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", false);
        yield* advanceClock("1 millis");
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", "");
      }),
    );
  });

  test("閉じる button を押すと、時間を待たずに閉じ始める", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifyError);
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", false);
        yield* play.click(dismiss(errorToast));
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", "");
      }),
    );
  });

  test("同じ通知を続けて出すと、2 枚重ねず、1 枚の timer を始め直す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifySuccess);
        yield* advanceClock("3 seconds");
        yield* play.click(notifySuccess);
        yield* play.expect(successToast).toHaveCount(1);
        yield* advanceClock("3999 millis");
        yield* play.expect(successToast).toHaveAttribute("data-ending-style", false);
        yield* advanceClock("1 millis");
        yield* play.expect(successToast).toHaveAttribute("data-ending-style", "");
      }),
    );
  });

  test("成功と失敗は別の通知として並び、成功だけが 4 秒で閉じ始める", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastPage, {});
        yield* play.click(notifySuccess);
        yield* play.click(notifyError);
        yield* play.expect(successToast).toHaveCount(1);
        yield* play.expect(errorToast).toHaveCount(1);
        yield* advanceClock("4 seconds");
        yield* play.expect(successToast).toHaveAttribute("data-ending-style", "");
        yield* play.expect(errorToast).toHaveAttribute("data-ending-style", false);
      }),
    );
  });
});
