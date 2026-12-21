import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";

import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import { focusTarget } from "../../shared/ui/focus-target";
import { accountPageHeaderView } from "../account-page-header-view";

const ProbeMessage = UiSchema.TaggedEnum({ EnteredPage: {} });

const PageHeaderFocusProbe = Html.component({
  name: "PageHeaderFocusProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { EnteredPage: ($) => $.run(focusTarget(ACCOUNT_PAGE_TITLE_ID)) },
  view: (h) =>
    h.div.children(
      accountPageHeaderView(h, "プロフィール", "名前とメールアドレス"),
      h.button.on("click", ProbeMessage.EnteredPage()).children("入る"),
    ),
});

describe("page の見出し", () => {
  test("画面に入った時の focusTarget(ACCOUNT_PAGE_TITLE_ID) で、h1 の見出しへ focus が移る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PageHeaderFocusProbe, {});
        const title = HtmlLocator.role("heading", { level: 1, name: "プロフィール" });
        yield* play.expect(title).toHaveAttribute("tabindex", "-1");
        yield* play.click(HtmlLocator.role("button", { name: "入る" }));
        yield* play.expect(title).toBeFocused();
      }),
    );
  });
});
