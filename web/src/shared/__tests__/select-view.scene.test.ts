import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { compactSelectView, fieldSelectView, SelectLabel } from "../ui/select-view";
import { runScoped } from "./effect-ui-runners";
import { ENABLED } from "./enabled";

const ProbeMessage = UiSchema.TaggedEnum({ Chose: { value: Schema.String } });
type ProbeMessage = typeof ProbeMessage.Type;

const OPTIONS = [
  { value: "ja", label: "日本語" },
  { value: "en", label: "English" },
  { value: "fr", label: "Français", isDisabled: true },
];

const probe = (
  render: (
    h: Html.H<ProbeMessage>,
    value: string,
    onChange: (value: string) => ProbeMessage,
  ) => View.Element<ProbeMessage>,
) =>
  Html.component({
    name: "SelectProbe",
    model: Schema.Struct({ value: Schema.String }),
    message: ProbeMessage,
  }).make({
    init: () => ({ value: "ja" }),
    update: { Chose: ($, { value }) => $.evolve({ value }) },
    view: (h, model) =>
      h.div.children(
        render(h, model.value, (value) => ProbeMessage.Chose({ value })),
        h.p.attr("role", "status").children(`選択: ${model.value}`),
      ),
  });

const compactProbe = (isDisabled: boolean) =>
  probe((h, value, onChange) =>
    compactSelectView(h, {
      id: "locale",
      ariaLabel: "言語",
      title: "言語を選ぶ",
      value,
      options: OPTIONS,
      isDisabled,
      onChange,
    }),
  );

const COMPACT_CLASS_TOKENS = [
  "aria-disabled:cursor-not-allowed",
  "aria-disabled:opacity-50",
  "block",
  "border",
  "border-input",
  "bg-transparent",
  "font-medium",
  "h-8",
  "md:text-sm",
  "pl-2",
  "pr-8",
  "py-1",
  "rounded-md",
  "text-base",
  "text-foreground",
  "truncate",
  "w-full",
];

const BASE_CLASS_TOKENS = [
  "aria-disabled:cursor-not-allowed",
  "aria-disabled:opacity-50",
  "block",
  "border",
  "border-input",
  "bg-transparent",
  "md:text-sm",
  "pl-3",
  "pr-8",
  "rounded-md",
  "text-base",
  "text-foreground",
  "truncate",
  "w-full",
];

const withoutTokens = (tokens: ReadonlyArray<string>) =>
  BASE_CLASS_TOKENS.filter((token) => !tokens.includes(token));

const IN_ROW_CLASS_TOKENS = [
  ...withoutTokens(["w-full", "text-base"]),
  "h-9",
  "text-sm",
  "w-28",
].toSorted();

const IN_FORM_CLASS_TOKENS = [...BASE_CLASS_TOKENS, "h-10", "sm:w-36"].toSorted();

const classTokensOf = (node: Locator.Node): ReadonlyArray<string> =>
  [...new Set((node.attrs?.["class"] ?? "").split(" ").filter((token) => token !== ""))].sort();

describe("compactSelectView", () => {
  test("aria-label と title を持つ native の select に、id と name と選択肢を描き、選ぶと onChange の message を受ける", async () => {
    const select = HtmlLocator.role("combobox", { name: "言語" });
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(compactProbe(false), {});
        s.expect(select)
          .toHaveAttributes({
            id: "locale",
            name: "locale",
            title: "言語を選ぶ",
            "aria-label": "言語",
            ...ENABLED,
          })
          .expect(select)
          .toHaveValue("ja")
          .expect(Locator.tag("option"))
          .toHaveCount(3)
          .expect(Locator.attr("value", "en"))
          .toHaveText("English")
          .change(select, { value: "en" })
          .expect(Locator.text("選択: en"))
          .toExist()
          .expect(select)
          .toHaveValue("en");
        expect(classTokensOf(s.get(select))).toEqual(COMPACT_CLASS_TOKENS.toSorted());
      }),
    );
  });

  test("選択肢の isDisabled は option の disabled になる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(compactProbe(false), {});
        s.expect(Locator.attr("value", "fr"))
          .toHaveAttribute("disabled", "")
          .expect(Locator.attr("value", "ja"))
          .toHaveAttribute("disabled", false);
      }),
    );
  });

  test("選んでいる値の option だけを selected にする", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(compactProbe(false), {});
        const selectedOf = (value: string) =>
          s.get(Locator.attr("value", value)).props?.["selected"];
        expect(["ja", "en", "fr"].map(selectedOf)).toEqual([true, false, false]);
        s.change(HtmlLocator.role("combobox", { name: "言語" }), { value: "en" });
        expect(["ja", "en", "fr"].map(selectedOf)).toEqual([false, true, false]);
      }),
    );
  });

  test("isDisabled の select は、focus を保てるよう aria-disabled で無効にし、選んでいる値のほかは選べない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(compactProbe(true), {});
        s.expect(HtmlLocator.role("combobox", { name: "言語" })).toHaveAttributes({
          disabled: false,
          "aria-disabled": "true",
        });
        s.expect(Locator.attr("value", "ja"))
          .toHaveAttribute("disabled", false)
          .expect(Locator.attr("value", "en"))
          .toHaveAttribute("disabled", "")
          .expect(Locator.attr("value", "fr"))
          .toHaveAttribute("disabled", "");
      }),
    );
  });
});

const fieldProbe = (label: SelectLabel, placement: "InRow" | "InForm", isDisabled = false) =>
  probe((h, value, onChange) =>
    fieldSelectView(h, {
      id: "timezone",
      label,
      value,
      options: OPTIONS,
      isDisabled,
      onChange,
      placement,
    }),
  );

describe("fieldSelectView", () => {
  test("Visible の label は label の for で select に結び、select を space-y-2 の div に包む", async () => {
    const select = HtmlLocator.label("言語");
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          fieldProbe(SelectLabel.Visible({ text: "言語" }), "InForm"),
          {},
        );
        s.expect(select)
          .toHaveAttributes({ id: "timezone", name: "timezone", "aria-label": false })
          .expect(Locator.tag("label"))
          .toHaveAttribute("for", "timezone")
          .expect(Locator.className("space-y-2"))
          .toExist()
          .change(select, { value: "en" })
          .expect(Locator.text("選択: en"))
          .toExist();
      }),
    );
  });

  test("AriaOnly の label は aria-label だけで名前を付け、label も包む div も描かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          fieldProbe(SelectLabel.AriaOnly({ text: "言語" }), "InRow"),
          {},
        );
        s.expect(HtmlLocator.role("combobox", { name: "言語" }))
          .toHaveAttribute("aria-label", "言語")
          .expect(Locator.tag("label"))
          .toBeAbsent()
          .expect(Locator.className("space-y-2"))
          .toBeAbsent();
        s.expect(Locator.inside(Locator.tag("div"), Locator.tag("div"))).toBeAbsent();
      }),
    );
  });

  test("isDisabled の field の select も aria-disabled で無効にする", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          fieldProbe(SelectLabel.Visible({ text: "言語" }), "InForm", true),
          {},
        );
        s.expect(HtmlLocator.label("言語")).toHaveAttributes({
          disabled: false,
          "aria-disabled": "true",
        });
      }),
    );
  });

  test("placement ごとに class が違い、InRow は h-9 w-28 text-sm、InForm は sm:w-36", async () => {
    const select = HtmlLocator.role("combobox", { name: "言語" });
    await runScoped(
      Effect.gen(function* () {
        const inRow = yield* HtmlScene.make(
          fieldProbe(SelectLabel.AriaOnly({ text: "言語" }), "InRow"),
          {},
        );
        expect(classTokensOf(inRow.get(select))).toEqual(IN_ROW_CLASS_TOKENS);
        const inForm = yield* HtmlScene.make(
          fieldProbe(SelectLabel.AriaOnly({ text: "言語" }), "InForm"),
          {},
        );
        expect(classTokensOf(inForm.get(select))).toEqual(IN_FORM_CLASS_TOKENS);
      }),
    );
  });
});
