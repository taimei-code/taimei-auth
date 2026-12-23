import { describe, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "./enabled";
import { Submission } from "../submission";
import {
  hiddenInputView,
  type InputViewConfig,
  inputView,
  searchInputView,
} from "../ui/input-view";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({ Typed: { value: Schema.String } });
type ProbeMessage = typeof ProbeMessage.Type;

type FixedConfig = Omit<InputViewConfig<ProbeMessage>, "value" | "onInput">;

const EMAIL: FixedConfig = {
  id: "email",
  label: "メールアドレス",
  type: "email",
  submission: Submission.Idle(),
  placeholder: "you@example.com",
  autocomplete: "email",
  enterKeyHint: "next",
  maybeErrorMessage: Option.none(),
};

const inputProbe = (config: FixedConfig) =>
  Html.component({
    name: "InputProbe",
    model: Schema.Struct({ value: Schema.String }),
    message: ProbeMessage,
  }).make({
    init: () => ({ value: "" }),
    update: { Typed: ($, { value }) => $.evolve({ value }) },
    view: (h, model) =>
      inputView(h, {
        ...config,
        value: model.value,
        onInput: (value) => ProbeMessage.Typed({ value }),
      }),
  });

const email = HtmlLocator.label("メールアドレス");

describe("inputView", () => {
  test("label を id で input に結び、打った値を onInput の message で受ける", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(inputProbe(EMAIL), {});
        s.expect(email)
          .toHaveAttributes({
            id: "email",
            name: "email",
            type: "email",
            required: "",
            "aria-invalid": "false",
            "aria-describedby": false,
            autocapitalize: "off",
            autocorrect: "off",
            spellcheck: "false",
          })
          .type(email, "a@example.com")
          .expect(email)
          .toHaveValue("a@example.com");
      }),
    );
  });

  test("誤りの文言を出し、aria-invalid と aria-describedby で hint と誤りの文言を指す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          inputProbe({
            ...EMAIL,
            hint: "会社のメールアドレス",
            maybeErrorMessage: Option.some("メールアドレスを入力してください"),
          }),
          {},
        );
        s.expect(email)
          .toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "email-hint email-error",
          })
          .expect(Locator.text("メールアドレスを入力してください"))
          .toHaveAttribute("id", "email-error")
          .expect(Locator.text("会社のメールアドレス"))
          .toHaveAttribute("id", "email-hint");
      }),
    );
  });

  test("aria-describedby は、空の hint も含めて在る方だけを指す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const hintOnly = yield* HtmlScene.make(inputProbe({ ...EMAIL, hint: "" }), {});
        hintOnly.expect(email).toHaveAttribute("aria-describedby", "email-hint");
        const errorOnly = yield* HtmlScene.make(
          inputProbe({ ...EMAIL, maybeErrorMessage: Option.some("違います") }),
          {},
        );
        errorOnly.expect(email).toHaveAttribute("aria-describedby", "email-error");
      }),
    );
  });

  test("text の input は、isAutoCorrectionOff の時だけ自動補正を切り、inputmode と maxlength を書く", async () => {
    const code = HtmlLocator.label("確認コード");
    const CODE: FixedConfig = {
      ...EMAIL,
      id: "code",
      label: "確認コード",
      type: "text",
      autocomplete: "one-time-code",
      inputMode: "numeric",
      maxLength: 6,
    };
    await runScoped(
      Effect.gen(function* () {
        const corrected = yield* HtmlScene.make(inputProbe(CODE), {});
        corrected.expect(code).toHaveAttributes({
          type: "text",
          inputmode: "numeric",
          maxlength: "6",
          autocapitalize: false,
          autocorrect: false,
          spellcheck: false,
        });
        const uncorrected = yield* HtmlScene.make(
          inputProbe({ ...CODE, isAutoCorrectionOff: true }),
          {},
        );
        uncorrected.expect(code).toHaveAttributes({
          autocapitalize: "off",
          autocorrect: "off",
          spellcheck: "false",
        });
      }),
    );
  });

  test("送信中は input を無効にし、失敗の後は打てる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const submitting = yield* HtmlScene.make(
          inputProbe({ ...EMAIL, submission: Submission.Submitting() }),
          {},
        );
        submitting.expect(email).toBeDisabled();
        const rejected = yield* HtmlScene.make(
          inputProbe({
            ...EMAIL,
            submission: Submission.Rejected({ message: "送れませんでした" }),
          }),
          {},
        );
        rejected.expect(email).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("isDisabled の input は必須の印と required を外す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(inputProbe({ ...EMAIL, isDisabled: true }), {});
        s.expect(email)
          .toHaveAttributes({ disabled: "", required: false })
          .expect(Locator.text("*"))
          .toBeAbsent();
      }),
    );
  });
});

const SearchProbe = Html.component({
  name: "SearchProbe",
  model: Schema.Struct({ value: Schema.String }),
  message: ProbeMessage,
}).make({
  init: () => ({ value: "" }),
  update: { Typed: ($, { value }) => $.evolve({ value }) },
  view: (h, model) =>
    searchInputView(h, {
      id: "company-search",
      label: "事業所を検索",
      placeholder: "名前で絞り込む",
      value: model.value,
      onInput: (value) => ProbeMessage.Typed({ value }),
      controls: "company-list",
    }),
});

describe("searchInputView", () => {
  test("search の landmark の中の searchbox に label を結び、絞る一覧を aria-controls で指す", async () => {
    const search = HtmlLocator.role("searchbox", { name: "事業所を検索" });
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SearchProbe, {});
        s.expect(HtmlLocator.role("search"))
          .toExist()
          .expect(search)
          .toHaveAttributes({ "aria-controls": "company-list", autocomplete: "off" })
          .type(search, "サンプル")
          .expect(search)
          .toHaveValue("サンプル");
      }),
    );
  });
});

const HiddenProbe = Html.component({
  name: "HiddenProbe",
  model: Schema.Null,
  message: ProbeMessage,
}).make({
  init: () => null,
  update: { Typed: ($) => $.model },
  view: (h) =>
    h.form.children(
      hiddenInputView(h, { name: "intent", value: "remove" }),
      hiddenInputView(h, { name: "intent", value: "keep", id: "intent-keep" }),
    ),
});

describe("hiddenInputView", () => {
  test("旧い形と同じく、name を既定の id にし、読み上げから隠した hidden の input を描く", async () => {
    const hidden = Locator.tag("input");
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HiddenProbe, {});
        s.expect(hidden)
          .toHaveCount(2)
          .expect(Locator.attr("id", "intent"))
          .toHaveAttributes({ type: "hidden", name: "intent", "aria-hidden": "true" })
          .expect(Locator.attr("id", "intent"))
          .toHaveValue("remove")
          .expect(Locator.attr("id", "intent-keep"))
          .toHaveValue("keep");
      }),
    );
  });
});
