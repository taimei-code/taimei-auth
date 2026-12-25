import { describe, expect, test } from "bun:test";
import { Effect, Logger, Option, Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Banknote, CirclePlay, Database, icons, LoaderCircle, Upload } from "lucide";

import { crashView } from "../crash-view";
import { focusField } from "../focus-field";
import { Submission } from "../submission";
import { alertTextView, maybeAlertTextView } from "../ui/alert-text-view";
import { buttonLinkView, buttonView, type ButtonViewConfig } from "../ui/button-view";
import { dialogView } from "../ui/dialog-view";
import { externalLinkView } from "../ui/external-link-view";
import { fileInputView } from "../ui/file-input-view";
import { RouteHref } from "../route-href";
import { focusTarget } from "../ui/focus-target";
import { type FormLayout, formView } from "../ui/form-view";
import {
  dialogLoadingStatusView,
  fullScreenStatusView,
  iconView,
  listLoadingStatusView,
  loadingStatusView,
  spinnerView,
} from "../ui/icon-view";
import {
  hiddenInputView,
  inputView,
  type InputViewConfig,
  searchInputView,
} from "../ui/input-view";
import { radioFieldsetView } from "../ui/radio-fieldset-view";
import { routeLinkView } from "../ui/route-link-view";
import { compactSelectView, fieldSelectView, SelectLabel } from "../ui/select-view";
import { settingRowView } from "../ui/setting-row-view";
import { runOnTestHost } from "./effect-ui-runners";
import { ALERT, button, it, SPINNER } from "./screen";

const Message = UiSchema.TaggedEnum({ Sent: { value: Schema.String } });
type Message = typeof Message.Type;

const send = (value: string) => Message.Sent({ value });

type Part = (h: Html.H<Message>, sent: string) => View.Content<Message>;

const many =
  (...parts: ReadonlyArray<Part>): Part =>
  (h, sent) =>
    h.div.children(parts.map((part) => part(h, sent)));

const probe = (part: Part) =>
  Html.component({
    name: "PartProbe",
    model: Schema.Struct({ sent: Schema.String }),
    message: Message,
  }).make({
    init: () => ({ sent: "" }),
    update: { Sent: ($, { value }) => $.evolve({ sent: value }) },
    view: (h, { sent }) =>
      h.section.children(part(h, sent), sent !== "" && h.p.attr("data-sent", sent).children(sent)),
  });

type Scene = Effect.Success<ReturnType<typeof HtmlScene.make<ReturnType<typeof probe>>>>;

type Expected = number | string | Readonly<Record<string, string | false | RegExp>>;

type Check = readonly [Locator.Locator, Expected];

const combobox = HtmlLocator.role("combobox", { name: "言語" });
const option = (value: string) => Locator.attr("value", value);
const email = HtmlLocator.label("メールアドレス");
const picker = Locator.attr("id", "avatar");
const radio = (name: string) => HtmlLocator.role("radio", { name });

const ENABLED = { disabled: false, "aria-disabled": false } as const;
const REMOVING = {
  label: "外す",
  type: "submit",
  submitValue: { name: "intent", value: "remove" },
} as const;
const BLOCKED_KEEPING_FOCUS = {
  disabled: false,
  "aria-disabled": "true",
  "data-disabled": "",
} as const;
const NATIVE_DISABLED = { disabled: "", "data-disabled": "" } as const;
const UNCORRECTED = { autocapitalize: "off", autocorrect: "off", spellcheck: "false" } as const;
const CORRECTED = { autocapitalize: false, autocorrect: false, spellcheck: false } as const;

const buttonOf =
  (config: Partial<ButtonViewConfig<Message>>): Part =>
  (h) =>
    buttonView(h, {
      label: "保存",
      type: "button",
      look: "outlineSmall",
      submission: Submission.Idle(),
      isBlocked: false,
      onClick: send("押した"),
      ...config,
    });

const inputOf =
  (config: Partial<InputViewConfig<Message>>): Part =>
  (h, sent) =>
    inputView(h, {
      id: "email",
      label: "メールアドレス",
      type: "email",
      value: sent,
      onInput: send,
      submission: Submission.Idle(),
      placeholder: "you@example.com",
      autocomplete: "email",
      enterKeyHint: "next",
      maybeErrorMessage: Option.none(),
      ...config,
    });

const LOCALES = [
  { value: "ja", label: "日本語" },
  { value: "en", label: "English" },
  { value: "fr", label: "Français", isDisabled: true },
];

const compactSelectOf =
  (isDisabled: boolean): Part =>
  (h, sent) =>
    compactSelectView(h, {
      id: "locale",
      ariaLabel: "言語",
      title: "言語を選ぶ",
      value: sent || "ja",
      options: LOCALES,
      isDisabled,
      onChange: send,
    });

const fieldSelectOf =
  (label: SelectLabel, isDisabled = false): Part =>
  (h, sent) =>
    fieldSelectView(h, {
      id: "timezone",
      label,
      value: sent || "ja",
      options: LOCALES,
      isDisabled,
      onChange: send,
      placement: "InForm",
    });

const VISIBLE = SelectLabel.Visible({ text: "言語" });

const searchOf =
  (value?: string): Part =>
  (h, sent) =>
    searchInputView(h, {
      id: "company-search",
      label: "事業所を検索",
      placeholder: "名前で絞り込む",
      value: value ?? sent,
      onInput: send,
      controls: "company-list",
    });

const hidden: Part = many(
  (h) => hiddenInputView(h, { name: "intent", value: "remove" }),
  (h) => hiddenInputView(h, { name: "intent", value: "keep", id: "intent-keep" }),
);

const fileInputOf =
  (submission: Submission, id = "avatar"): Part =>
  (h) =>
    fileInputView(h, {
      id,
      label: "画像を選ぶ",
      submittingLabel: "送信中",
      accept: "image/png",
      describedBy: "avatar-help",
      submission,
      onSelect: (files) => send(files.map((file) => file.name).join()),
    });

const formOf =
  (layout: FormLayout, ariaLabel?: string): Part =>
  (h) =>
    formView(h, {
      layout,
      ...(ariaLabel === undefined ? {} : { ariaLabel }),
      onSubmit: send("送信した"),
      children: [
        buttonView(h, {
          label: "登録",
          type: "submit",
          look: "primary",
          submission: Submission.Idle(),
          isBlocked: false,
        }),
      ],
    });

const radiosOf =
  (isDisabled: boolean, id = "org-code"): Part =>
  (h, sent) =>
    radioFieldsetView(h, {
      id,
      legend: "事業所の区分",
      name: "org_code",
      options: [
        { value: "corporation", label: "法人" },
        { value: "individual", label: "個人事業主" },
      ],
      selected: sent === "corporation" ? "corporation" : "individual",
      onSelect: send,
      isDisabled,
    });

const dialogOf =
  (title: string): Part =>
  (h) =>
    dialogView(h, {
      key: title,
      open: true,
      title,
      description: "説明",
      body: [],
      isClosingBlocked: false,
      onRequestClose: send("閉じる"),
      onClosed: send("閉じた"),
    });

const settingRow: Part = (h) =>
  h.ul.children(
    settingRowView(h, {
      titleId: "mfa-title",
      title: "二要素認証",
      description: "ログイン時に確認します",
      details: [h.p.children("設定済み")],
      actions: [h.button.children("変更")],
    }),
  );

const LUCIDE_SVG = {
  xmlns: "http://www.w3.org/2000/svg",
  width: "24",
  height: "24",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "2",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const;

const inSvg = (tag: string) => Locator.inside(Locator.tag("svg"), Locator.tag(tag));
const byId = (id: string) => Locator.attr("id", id);
const link = (name: string) => HtmlLocator.role("link", { name });
const SPA_HREF = RouteHref.make("/account");
const STATUS = HtmlLocator.role("status");

const shownAs: ReadonlyArray<readonly [string, Part, ReadonlyArray<Check>]> = [
  [
    "送信前の button は、label を名前にして無効の印を持たない",
    buttonOf({ submittingLabel: "保存中" }),
    [
      [button("保存"), { type: "button", ...ENABLED, "data-disabled": false }],
      [button("保存"), { "aria-describedby": false }],
      [SPINNER, 0],
    ],
  ],
  [
    "送信中と止めた button は focus を残したまま無効にし、送信中だけ label を替えて回る icon を出す",
    many(
      buttonOf({ submission: Submission.Submitting(), submittingLabel: "保存中" }),
      buttonOf({ label: "削除", isBlocked: true }),
    ),
    [
      [button("保存中"), BLOCKED_KEEPING_FOCUS],
      [button("削除"), BLOCKED_KEEPING_FOCUS],
      [SPINNER, { "aria-hidden": "true" }],
    ],
  ],
  [
    "値を送る button は name と value を持ち、止めた時だけ native の disabled にする",
    many(
      buttonOf(REMOVING),
      buttonOf({ ...REMOVING, label: "止めた", isBlocked: true }),
      buttonOf({ ...REMOVING, label: "送信中", submission: Submission.Submitting() }),
    ),
    [
      [button("外す"), { type: "submit", name: "intent", value: "remove", disabled: false }],
      [button("止めた"), { ...NATIVE_DISABLED, "aria-disabled": false }],
      [button("送信中"), { disabled: false, "aria-disabled": "true" }],
    ],
  ],
  [
    "icon と読み上げだけの前置きを持つ button は、前置きを名前に含め、説明を指す",
    buttonOf({ icon: Upload, accessibleNamePrefix: "写真を", describedBy: "photo-help" }),
    [
      [button("写真を保存"), { "aria-describedby": "photo-help" }],
      [Locator.className("sr-only"), "写真を"],
      [Locator.tag("svg"), { "aria-hidden": "true" }],
      [SPINNER, 0],
    ],
  ],
  [
    "一覧の行の button は、label と note を名前にし、送信中も label を替えない",
    buttonOf({
      look: "listRow",
      label: "株式会社サンプル",
      note: "現在",
      submission: Submission.Submitting(),
      submittingLabel: "切り替え中",
    }),
    [
      [button("株式会社サンプル現在"), BLOCKED_KEEPING_FOCUS],
      [Locator.text("現在"), 1],
    ],
  ],
  [
    "link は行き先を持ち、外への link は SPA の router に横取りさせない rel を持つ",
    many(
      (h) => buttonLinkView(h, { label: "戻る", href: "/account" }),
      (h) => externalLinkView(h, { label: "開く", href: "/auth" }),
      (h) => routeLinkView(h, { label: "進む", href: SPA_HREF, look: "text" }),
    ),
    [
      [link("戻る"), { href: "/account" }],
      [link("開く"), { href: "/auth", rel: "external" }],
      [link("進む"), { href: "/account", rel: false }],
    ],
  ],
  [
    "小さい select は、aria-label と title を持ち、選べない選択肢だけを無効にする",
    compactSelectOf(false),
    [
      [combobox, { id: "locale", name: "locale", title: "言語を選ぶ", "aria-label": "言語" }],
      [combobox, ENABLED],
      [Locator.tag("label"), 0],
      [Locator.tag("option"), 3],
      [option("en"), "English"],
      [option("ja"), { disabled: false }],
      [option("fr"), { disabled: "" }],
    ],
  ],
  [
    "無効の select は、focus を残したまま無効にし、選んでいる値のほかを選べなくする",
    compactSelectOf(true),
    [
      [combobox, { disabled: false, "aria-disabled": "true" }],
      [option("ja"), { disabled: false }],
      [option("en"), { disabled: "" }],
      [option("fr"), { disabled: "" }],
    ],
  ],
  [
    "見える label の select は、label を for で結ぶ",
    fieldSelectOf(VISIBLE),
    [
      [HtmlLocator.label("言語"), { id: "timezone", name: "timezone", "aria-label": false }],
      [Locator.tag("label"), { for: "timezone" }],
    ],
  ],
  [
    "無効の欄の select も、focus を残したまま無効にする",
    fieldSelectOf(VISIBLE, true),
    [[HtmlLocator.label("言語"), { disabled: false, "aria-disabled": "true" }]],
  ],
  [
    "email の input は、必須の印と属性を持ち、自動補正を切る",
    inputOf({}),
    [
      [email, { id: "email", name: "email", type: "email", required: "", ...UNCORRECTED }],
      [email, { placeholder: "you@example.com", autocomplete: "email", enterkeyhint: "next" }],
      [email, { "aria-invalid": "false", "aria-describedby": false, ...ENABLED }],
      [Locator.text("*", { exact: true }), { "aria-hidden": "true" }],
    ],
  ],
  [
    "hint と誤りのある input は、aria-invalid で、在る方を説明として指す",
    many(
      inputOf({ hint: "会社のもの", maybeErrorMessage: Option.some("違います") }),
      inputOf({ id: "hinted", hint: "" }),
      inputOf({ id: "wrong", maybeErrorMessage: Option.some("違います") }),
    ),
    [
      [byId("email"), { "aria-invalid": "true", "aria-describedby": "email-hint email-error" }],
      [byId("email-hint"), "会社のもの"],
      [byId("email-error"), "違います"],
      [byId("hinted"), { "aria-describedby": "hinted-hint" }],
      [byId("wrong"), { "aria-describedby": "wrong-error" }],
    ],
  ],
  [
    "text の input は、inputmode と maxlength を持ち、自動補正は指定した時だけ切る",
    many(
      inputOf({ type: "text", inputMode: "numeric", maxLength: 6 }),
      inputOf({ id: "raw", type: "text", isAutoCorrectionOff: true }),
    ),
    [
      [byId("email"), { type: "text", inputmode: "numeric", maxlength: "6", ...CORRECTED }],
      [byId("raw"), UNCORRECTED],
    ],
  ],
  [
    "input は送信中と無効の指定で打てなくなり、無効なら必須でなくなる",
    many(
      inputOf({ submission: Submission.Submitting() }),
      inputOf({ id: "failed", submission: Submission.Rejected({ message: "失敗" }) }),
      inputOf({ id: "off", isDisabled: true }),
    ),
    [
      [byId("email"), { disabled: "" }],
      [byId("failed"), ENABLED],
      [byId("off"), { disabled: "", required: false }],
      [Locator.text("*"), 2],
    ],
  ],
  [
    "検索の input は、search の landmark の中で、絞る一覧を指す",
    searchOf(),
    [
      [HtmlLocator.role("search"), 1],
      [
        HtmlLocator.role("searchbox", { name: "事業所を検索" }),
        { "aria-controls": "company-list", autocomplete: "off", ...UNCORRECTED },
      ],
    ],
  ],
  [
    "hidden の input は、読み上げから隠し、id を渡さなければ name を id にする",
    hidden,
    [
      [Locator.tag("input"), 2],
      [byId("intent"), { type: "hidden", name: "intent", "aria-hidden": "true" }],
      [byId("intent-keep"), { type: "hidden", name: "intent" }],
    ],
  ],
  [
    "file の input は画面から隠して label を押す先にし、送信中だけ無効にして label を替える",
    many(
      fileInputOf(Submission.Idle()),
      fileInputOf(Submission.Submitting(), "sending"),
      fileInputOf(Submission.Rejected({ message: "失敗" }), "failed"),
    ),
    [
      [picker, { name: "avatar", type: "file", accept: "image/png", disabled: false }],
      [picker, { "aria-describedby": "avatar-help", class: /sr-only/ }],
      [Locator.attr("for", "avatar"), "画像を選ぶ"],
      [byId("sending"), { disabled: "" }],
      [Locator.attr("for", "sending"), "送信中"],
      [Locator.inside(Locator.attr("for", "sending"), SPINNER), 1],
      [byId("failed"), ENABLED],
      [Locator.attr("for", "failed"), "画像を選ぶ"],
      [Locator.inside(Locator.tag("label"), Locator.tag("svg")), 3],
    ],
  ],
  [
    "form は browser の検査を切り、必須の印の説明を出し、渡した名前だけを持つ",
    many(formOf("space-y-4", "登録フォーム"), (h, sent) =>
      h.div.id("unnamed").children(formOf("space-y-3")(h, sent)),
    ),
    [
      [HtmlLocator.role("form", { name: "登録フォーム" }), { novalidate: "" }],
      [Locator.inside(byId("unnamed"), Locator.tag("form")), { "aria-label": false }],
      [Locator.text("* は必須の項目です。", { exact: true }), 2],
    ],
  ],
  [
    "radio の組は legend を名前にして name と id を持ち、無効ならどの radio も native の disabled にする",
    many(radiosOf(false), radiosOf(true, "off")),
    [
      [byId("org-code"), { "aria-disabled": false }],
      [byId("org-code-legend"), "事業所の区分"],
      [byId("org-code-corporation"), { name: "org_code", disabled: false }],
      [byId("off-corporation"), NATIVE_DISABLED],
      [byId("off-individual"), NATIVE_DISABLED],
    ],
  ],
  [
    "同じ画面に置いた 2 つの dialog は、それぞれの題で開く",
    many(dialogOf("甲"), dialogOf("乙")),
    [
      [HtmlLocator.role("dialog", { name: "甲" }), 1],
      [HtmlLocator.role("dialog", { name: "乙" }), 1],
    ],
  ],
  [
    "設定の行は、focus できる h2 の見出しと、説明と操作を出す",
    settingRow,
    [
      [
        HtmlLocator.role("heading", { level: 2, name: "二要素認証" }),
        { id: "mfa-title", tabindex: "-1" },
      ],
      [Locator.text("ログイン時に確認します"), 1],
      [Locator.text("設定済み"), 1],
      [button("変更"), 1],
    ],
  ],
  [
    "失敗の文言は alert で出し、文言が無い時は何も出さない",
    many(
      (h) => alertTextView(h, "読めません"),
      (h) => h.div.children(maybeAlertTextView(h, Option.some("送れません"))),
      (h) => h.div.children(maybeAlertTextView(h, Option.none())),
    ),
    [
      [ALERT, 2],
      [Locator.text("読めません"), { role: "alert" }],
      [Locator.text("送れません"), { role: "alert" }],
      [Locator.tag("p"), 2],
    ],
  ],
  [
    "icon は、読み上げから隠した svg と子の要素で描く",
    (h) => iconView(h, Upload),
    [
      [Locator.tag("svg"), LUCIDE_SVG],
      [inSvg("polyline"), 1],
      [inSvg("line"), 1],
      [inSvg("path"), { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
    ],
  ],
  [
    "icon は、circle・rect・polygon・ellipse の子も描く",
    many(
      (h) => iconView(h, Banknote),
      (h) => iconView(h, CirclePlay),
      (h) => iconView(h, Database),
    ),
    [
      [inSvg("rect"), 1],
      [inSvg("circle"), 2],
      [inSvg("polygon"), 1],
      [inSvg("ellipse"), 1],
    ],
  ],
  [
    "spinner は、回る icon で描く",
    (h) => spinnerView(h),
    [
      [SPINNER, LUCIDE_SVG],
      [inSvg("path"), LoaderCircle.length],
    ],
  ],
  [
    "読み込み中の表示は、どれも回る icon と読み上げの文言を持つ",
    many(
      ...[
        loadingStatusView,
        fullScreenStatusView,
        listLoadingStatusView,
        dialogLoadingStatusView,
      ].map(
        (view): Part =>
          (h) =>
            view(h, "読み込み中"),
      ),
    ),
    [
      [STATUS, 4],
      [Locator.attr("aria-live", "polite"), 4],
      [Locator.inside(STATUS, SPINNER), 4],
      [Locator.inside(STATUS, Locator.className("sr-only")), 4],
      [Locator.text("読み込み中"), 4],
    ],
  ],
];

const operated: ReadonlyArray<readonly [string, Part, (s: Scene) => void, string | null]> = [
  ["button を押すと message を送る", buttonOf({}), (s) => s.click(button("保存")), "押した"],
  [
    "送信中の button は押しても送らない",
    buttonOf({ submission: Submission.Submitting() }),
    (s) => s.click(button("保存")).expectIgnored(),
    null,
  ],
  [
    "止めた button は押しても送らない",
    buttonOf({ isBlocked: true }),
    (s) => s.click(button("保存")).expectIgnored(),
    null,
  ],
  [
    "小さい select で選ぶと、値を送り、選んだ option だけを selected にする",
    compactSelectOf(false),
    (s) => {
      const selected = () =>
        ["ja", "en", "fr"].map((value) => s.get(option(value)).props?.selected);
      expect(selected()).toEqual([true, false, false]);
      s.change(combobox, { value: "en" }).expect(combobox).toHaveValue("en");
      expect(selected()).toEqual([false, true, false]);
    },
    "en",
  ],
  [
    "欄の select で選ぶと、選んだ値を送る",
    fieldSelectOf(VISIBLE),
    (s) => s.change(HtmlLocator.label("言語"), { value: "en" }),
    "en",
  ],
  [
    "input に打つと、打った値を送って出す",
    inputOf({}),
    (s) => s.type(email, "a@example.com").expect(email).toHaveValue("a@example.com"),
    "a@example.com",
  ],
  [
    "検索の input に打つと、打った値を送る",
    searchOf(),
    (s) => s.type(HtmlLocator.role("searchbox"), "サンプル"),
    "サンプル",
  ],
  [
    "hidden と検索の input は、渡した値を持つ",
    many(hidden, searchOf("絞り込み中")),
    (s) =>
      s
        .expect(byId("intent"))
        .toHaveValue("remove")
        .expect(byId("intent-keep"))
        .toHaveValue("keep")
        .expect(byId("company-search"))
        .toHaveValue("絞り込み中"),
    null,
  ],
  [
    "file を選ぶと選んだ File を送り、同じ file を選び直せるよう値を空に保つ",
    fileInputOf(Submission.Idle()),
    (s) =>
      s
        .change(picker, { files: [new File(["x"], "icon.png")] })
        .expect(picker)
        .toHaveValue(""),
    "icon.png",
  ],
  [
    "form を送信すると message を送る",
    formOf("space-y-4"),
    (s) => s.click(button("登録")),
    "送信した",
  ],
  [
    "radio を選ぶと、値を送って check する",
    radiosOf(false),
    (s) =>
      s
        .click(radio("法人"))
        .expect(radio("法人"))
        .toBeChecked()
        .expect(radio("法人"))
        .toHaveValue("corporation"),
    "corporation",
  ],
];

const render = (part: Part) => HtmlScene.make(probe(part), {});

describe("共有の部品の描き方", () => {
  it.each(shownAs)("%s", function* ([, part, checks]) {
    const s = yield* render(part);
    for (const [locator, expected] of checks) {
      if (typeof expected === "number") {
        s.expect(locator).toHaveCount(expected);
      } else if (typeof expected === "string") {
        s.expect(locator).toHaveText(expected);
      } else {
        s.expect(locator).toHaveAttributes(expected);
      }
    }
  });

  it.each(operated)("%s", function* ([, part, operate, sent]) {
    const s = yield* render(part);
    operate(s);
    s.expect(Locator.attr("data-sent", sent ?? /.*/)).toHaveCount(sent === null ? 0 : 1);
  });

  test("lucide のどの icon も、iconView が描く子の要素だけで書かれている", () => {
    const drawn = new Set("path circle line rect polyline polygon ellipse g".split(" "));
    const undrawn = Object.entries(icons).flatMap(([name, icon]) =>
      icon.flatMap(([tag]) => (drawn.has(tag) ? [] : [`${name}: ${tag}`])),
    );
    expect(undrawn).toEqual([]);
  });
});

const FocusProbe = Html.component({
  name: "FocusProbe",
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Sent: ($, { value }) => $.run(value === "title" ? focusTarget(value) : focusField(value)),
  },
  view: (h) =>
    h.div.children(
      inputOf({})(h, ""),
      h.h2.ref(Html.ref("title", "h1")).id("title").attr("tabindex", "-1").children("見出し"),
      ["email", "title", "missing"].map((id) =>
        h.button.on("click", send(id)).children(`${id} へ`),
      ),
    ),
});

describe("focus の移し先", () => {
  it.each([
    ["inputView が描いた input", "email", email],
    ["h2 の見出し", "title", HtmlLocator.role("heading", { name: "見出し" })],
    ["無い欄を指しても失敗せず、押した button", "missing", button("missing へ")],
  ])("%s に focus がある", function* ([, id, focused]) {
    const play = yield* HtmlPlay.make(FocusProbe, {});
    yield* play.click(button(`${id} へ`));
    yield* play.expect(focused).toBeFocused();
  });
});

const Crashing = Html.component({
  name: "Crashing",
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: { Sent: ($) => $.model },
  view: () => {
    throw new Error("view が落ちた");
  },
});

test("root が落ちると、代わりに再読み込みを促す見出しを出す", async () => {
  const shown = await runOnTestHost(
    Effect.gen(function* () {
      const root = yield* TestHost.mount(Crashing, {}, { fallback: crashView }).pipe(
        Effect.provide(Logger.layer([])),
      );
      const name = "問題が発生しました。ページを再読み込みしてください。";
      return root.query(HtmlLocator.role("heading", { level: 1, name }));
    }),
  );
  expect(shown).toBeDefined();
});
