import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { Upload } from "lucide";

import { Submission } from "../submission";
import { type ButtonViewConfig, buttonLinkView, buttonView } from "../ui/button-view";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ Pressed: {} });
type ProbeMessage = typeof ProbeMessage.Type;

const PRESSED = "押された";

const buttonProbe = (config: ButtonViewConfig<ProbeMessage>) =>
  Html.component({
    name: "ButtonProbe",
    model: Schema.Struct({ pressed: Schema.Boolean }),
    message: ProbeMessage,
  }).make({
    init: () => ({ pressed: false }),
    update: { Pressed: ($) => $.evolve({ pressed: true }) },
    view: (h, model) =>
      h.div.children(
        buttonView(h, config),
        model.pressed && h.p.attr("role", "status").children(PRESSED),
      ),
  });

const SAVE: ButtonViewConfig<ProbeMessage> = {
  label: "保存",
  type: "button",
  look: "outlineSmall",
  submission: Submission.Idle(),
  isBlocked: false,
  onClick: ProbeMessage.Pressed(),
};

const OUTLINE_SMALL_CLASS_TOKENS = [
  "[&_svg]:pointer-events-none",
  "[&_svg]:shrink-0",
  "[&_svg]:size-4",
  "aria-disabled:opacity-50",
  "aria-disabled:pointer-events-none",
  "bg-background",
  "border",
  "border-input",
  "disabled:opacity-50",
  "disabled:pointer-events-none",
  "focus-visible:outline-none",
  "focus-visible:ring-2",
  "focus-visible:ring-offset-2",
  "focus-visible:ring-ring",
  "font-medium",
  "gap-2",
  "h-9",
  "hover:bg-accent",
  "hover:text-accent-foreground",
  "inline-flex",
  "items-center",
  "justify-center",
  "px-3",
  "ring-offset-background",
  "rounded-md",
  "text-sm",
  "transition-colors",
  "whitespace-nowrap",
];

const classTokensOf = (node: Locator.Node): ReadonlyArray<string> =>
  [...new Set((node.attrs?.["class"] ?? "").split(" ").filter((token) => token !== ""))].sort();

const save = HtmlLocator.role("button", { name: "保存" });
const pressed = HtmlLocator.role("status");
const spinner = Locator.className("animate-spin");

describe("buttonView", () => {
  test("look の class を付け、送信前は submittingLabel でなく label を名前にし、押すと onClick の message を送る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(buttonProbe({ ...SAVE, submittingLabel: "保存中" }), {});
        expect(classTokensOf(s.get(save))).toEqual(OUTLINE_SMALL_CLASS_TOKENS);
        s.expect(save)
          .toHaveAttributes({
            type: "button",
            "aria-disabled": false,
            "data-disabled": false,
            "aria-describedby": false,
          })
          .click(save)
          .expect(pressed)
          .toHaveText(PRESSED);
      }),
    );
  });

  test("送信中は spinner と送信中の label を出し、focus を残したまま押しても message を送らない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          buttonProbe({ ...SAVE, submission: Submission.Submitting(), submittingLabel: "保存中" }),
          {},
        );
        const saving = HtmlLocator.role("button", { name: "保存中" });
        s.expect(saving)
          .toHaveAttributes({ "aria-disabled": "true", "data-disabled": "", disabled: false })
          .expect(spinner)
          .toHaveAttribute("aria-hidden", "true")
          .click(saving)
          .expectIgnored()
          .expect(pressed)
          .toBeAbsent();
      }),
    );
  });

  test("isBlocked の button は focus を残したまま押しても message を送らない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(buttonProbe({ ...SAVE, isBlocked: true }), {});
        s.expect(save)
          .toHaveAttributes({ "aria-disabled": "true", "data-disabled": "", disabled: false })
          .click(save)
          .expectIgnored()
          .expect(pressed)
          .toBeAbsent();
      }),
    );
  });

  test("submitValue を持つ button は name と value を送り、isBlocked の時だけ native の disabled にする", async () => {
    const remove = HtmlLocator.role("button", { name: "外す" });
    const removing: ButtonViewConfig<ProbeMessage> = {
      ...SAVE,
      label: "外す",
      type: "submit",
      submitValue: { name: "intent", value: "remove" },
    };
    await runScoped(
      Effect.gen(function* () {
        const enabled = yield* HtmlScene.make(buttonProbe(removing), {});
        enabled
          .expect(remove)
          .toHaveAttributes({ type: "submit", name: "intent", value: "remove", disabled: false });
        const blocked = yield* HtmlScene.make(buttonProbe({ ...removing, isBlocked: true }), {});
        blocked
          .expect(remove)
          .toHaveAttributes({ disabled: "", "data-disabled": "", "aria-disabled": false });
        const submitting = yield* HtmlScene.make(
          buttonProbe({ ...removing, submission: Submission.Submitting() }),
          {},
        );
        submitting.expect(remove).toHaveAttributes({ disabled: false, "aria-disabled": "true" });
      }),
    );
  });

  test("icon を label の前に、accessibleNamePrefix を sr-only で名前の前に出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          buttonProbe({
            ...SAVE,
            icon: Upload,
            accessibleNamePrefix: "写真を",
            describedBy: "photo-help",
          }),
          {},
        );
        s.expect(HtmlLocator.role("button", { name: "写真を保存" }))
          .toHaveAttribute("aria-describedby", "photo-help")
          .expect(Locator.className("sr-only"))
          .toHaveText("写真を")
          .expect(Locator.tag("svg"))
          .toHaveAttribute("aria-hidden", "true")
          .expect(spinner)
          .toBeAbsent();
      }),
    );
  });

  test("listRow の button は label と note を別の span で出し、送信中も submittingLabel を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          buttonProbe({
            ...SAVE,
            look: "listRow",
            label: "株式会社サンプル",
            note: "現在",
            submission: Submission.Submitting(),
            submittingLabel: "切り替え中",
          }),
          {},
        );
        s.expect(HtmlLocator.role("button", { name: "株式会社サンプル現在" }))
          .toExist()
          .expect(Locator.className("break-all"))
          .toHaveText("株式会社サンプル")
          .expect(Locator.className("shrink-0"))
          .toHaveText("現在");
      }),
    );
  });
});

const LinkProbe = Html.component({
  name: "LinkProbe",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) => buttonLinkView(h, { label: "アプリケーションに戻る", href: "/account" }),
});

describe("buttonLinkView", () => {
  test("primary の見た目の link を描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LinkProbe, {});
        s.expect(HtmlLocator.role("link", { name: "アプリケーションに戻る" })).toHaveAttributes({
          href: "/account",
          class: /\bw-full\b/,
        });
      }),
    );
  });
});
