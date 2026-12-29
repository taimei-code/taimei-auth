import { describe, expect } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { it, passes } from "../../shared/__tests__/screen";
import { NoticeTone } from "../../shared/notice-tone";
import { NoticeToast, noticeOf, noticeToastView } from "../toast-view";

const Message = UiSchema.TaggedEnum({ Notified: { tone: NoticeTone, text: Schema.String } });

const Notifier = Html.component({
  name: "Notifier",
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Notified: ($, { tone, text }) =>
      $.send(NoticeToast, { _tag: "RequestedAdd", toast: noticeOf(tone, text) }),
  },
  view: (h) =>
    h.div.children(
      [
        ["成功を通知", "Success", "保存しました"] as const,
        ["失敗を通知", "Error", "失敗しました"] as const,
        ["同じ文言の失敗を通知", "Error", "保存しました"] as const,
        ["壊れた文字を通知", "Error", "a\ud800b"] as const,
      ].map(([label, tone, text]) =>
        h.button.on("click", Message.Notified({ tone, text })).children(label),
      ),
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

const button = (name: string) => HtmlLocator.role("button", { name });
const SUCCEED = button("成功を通知");
const FAIL = button("失敗を通知");
const SUCCESS = HtmlLocator.role("dialog", { name: "保存しました" });
const FAILURE = HtmlLocator.role("alertdialog", { name: "失敗しました" });
const closeOf = (toast: Locator.Locator) => Locator.inside(toast, button("閉じる"));

const open = HtmlPlay.make(ToastPage, {});

const closing = (play: Effect.Success<typeof open>, toast: Locator.Locator, is: boolean) =>
  play.expect(toast).toHaveAttribute("data-ending-style", is ? "" : false);

describe("通知", () => {
  it("通知が無い間も、子の layout に箱を足さずに、読み上げる「通知」の領域を置く", function* () {
    const play = yield* open;
    yield* play
      .expect(HtmlLocator.role("region", { name: "通知" }))
      .toHaveAttributes({ "aria-live": "polite" });
    yield* play.expect(Locator.className("contents")).toHaveCount(1);
    yield* play.expect(SUCCEED).toExist();
    yield* play.expect(Locator.attr("data-toast-root")).toBeAbsent();
  });

  it("成功は dialog、失敗は alertdialog として本文と閉じる button を出し、失敗だけを失敗の色にする", function* () {
    const play = yield* open;
    yield* play.click(SUCCEED);
    yield* play.click(FAIL);
    yield* play.expect(SUCCESS).toHaveAttributes({ "data-type": "Success", class: /^[^ ]/ });
    yield* play.expect(FAILURE).toHaveAttributes({ "data-type": "Error", class: /destructive/ });
    yield* play.expect(Locator.inside(SUCCESS, Locator.tag("p"))).toHaveText("保存しました");
    yield* play.expect(closeOf(SUCCESS)).toExist();
    yield* play.expect(closeOf(FAILURE)).toExist();
    expect(play.root.get(SUCCESS).attrs?.["class"]).not.toContain("destructive");
  });

  it.each([
    ["成功", SUCCEED, SUCCESS, 4000],
    ["失敗", FAIL, FAILURE, 10_000],
  ])(
    "%sの通知は、決めた時間が過ぎるまで残り、過ぎると閉じ始める",
    function* ([, notify, toast, millis]) {
      const play = yield* open;
      yield* play.click(notify);
      yield* passes(millis - 1);
      yield* closing(play, toast, false);
      yield* passes(1);
      yield* closing(play, toast, true);
    },
  );

  it("閉じる button を押すと、時間を待たずに閉じ始める", function* () {
    const play = yield* open;
    yield* play.click(FAIL);
    yield* closing(play, FAILURE, false);
    yield* play.click(closeOf(FAILURE));
    yield* closing(play, FAILURE, true);
  });

  it("同じ通知を続けて出すと、重ねずに 1 枚の時間を測り直す", function* () {
    const play = yield* open;
    yield* play.click(SUCCEED);
    yield* passes("3 seconds");
    yield* play.click(SUCCEED);
    yield* play.expect(SUCCESS).toHaveCount(1);
    yield* passes(3999);
    yield* closing(play, SUCCESS, false);
    yield* passes(1);
    yield* closing(play, SUCCESS, true);
  });

  it("同じ文言でも成功と失敗は別の通知として並ぶ", function* () {
    const play = yield* open;
    yield* play.click(SUCCEED);
    yield* play.click(button("同じ文言の失敗を通知"));
    yield* play.expect(SUCCESS).toExist();
    yield* play.expect(HtmlLocator.role("alertdialog", { name: "保存しました" })).toExist();
  });

  it("対にならない surrogate を含む文言も、通知に出せる", function* () {
    const play = yield* open;
    yield* play.click(button("壊れた文字を通知"));
    yield* play.expect(HtmlLocator.role("alertdialog", { name: "a\ud800b" })).toExist();
  });
});
