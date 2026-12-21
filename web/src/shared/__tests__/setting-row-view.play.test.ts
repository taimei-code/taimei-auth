import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";

import { Submission } from "../submission";
import { buttonView } from "../ui/button-view";
import { focusTarget } from "../ui/focus-target";
import { settingRowView } from "../ui/setting-row-view";
import { runOnTestHost } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ ClosedDialog: {} });

const SettingRowFocusProbe = Html.component({
  name: "SettingRowFocusProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { ClosedDialog: ($) => $.run(focusTarget("mfa-title")) },
  view: (h) =>
    h.div.children(
      h.ul.children(
        settingRowView(h, {
          titleId: "mfa-title",
          title: "二要素認証",
          description: "ログイン時に確認します",
          details: [],
          actions: [],
        }),
      ),
      buttonView(h, {
        label: "閉じ終わる",
        type: "button",
        look: "outlineSmall",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: ProbeMessage.ClosedDialog(),
      }),
    ),
});

describe("settingRowView の見出し", () => {
  test("dialog が閉じ終わった後の focusTarget(titleId) で、h2 の見出しへ focus が移る", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettingRowFocusProbe, {});
        const title = HtmlLocator.role("heading", { level: 2, name: "二要素認証" });
        yield* play.expect(title).toHaveAttribute("tabindex", "-1");
        yield* play.click(HtmlLocator.role("button", { name: "閉じ終わる" }));
        yield* play.expect(title).toBeFocused();
      }),
    );
  });
});
