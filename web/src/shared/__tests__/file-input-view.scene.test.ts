import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "./enabled";
import { Submission } from "../submission";
import { fileInputView } from "../ui/file-input-view";
import { runScoped } from "./effect-ui-runners";

const ProbeMessage = UiSchema.TaggedEnum({
  Chose: { files: Schema.Array(Schema.instanceOf(File)) },
});

const fileInputProbe = (submission: Submission) =>
  Html.component({
    name: "FileInputProbe",
    model: Schema.Struct({ names: Schema.Array(Schema.String) }),
    message: ProbeMessage,
  }).make({
    init: () => ({ names: [] }),
    update: { Chose: ($, { files }) => $.evolve({ names: files.map((file) => file.name) }) },
    view: (h, model) =>
      h.div.children(
        fileInputView(h, {
          id: "avatar",
          label: "画像を選ぶ",
          submittingLabel: "送信中",
          accept: "image/png",
          describedBy: "avatar-help",
          submission,
          onSelect: (files) => ProbeMessage.Chose({ files }),
        }),
        h.p.attr("role", "status").children(`選んだ file: ${model.names.join(",")}`),
      ),
  });

const LABEL_CLASS_TOKENS = [
  "[&_svg]:size-4",
  "cursor-pointer",
  "gap-2",
  "hover:underline",
  "inline-flex",
  "items-center",
  "peer-focus-visible:ring-2",
  "peer-focus-visible:ring-ring",
  "rounded-sm",
  "text-primary",
  "text-sm",
];

const classTokensOf = (node: Locator.Node): ReadonlyArray<string> =>
  [...new Set((node.attrs?.["class"] ?? "").split(" ").filter((token) => token !== ""))].sort();

const picker = HtmlLocator.label("画像を選ぶ");
const label = Locator.tag("label");
const input = Locator.attr("id", "avatar");

describe("fileInputView", () => {
  test("label を for で file の input に結び、input は画面から隠して label を button の代わりに見せる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(fileInputProbe(Submission.Idle()), {});
        s.expect(picker)
          .toHaveAttributes({
            id: "avatar",
            name: "avatar",
            type: "file",
            accept: "image/png",
            "aria-describedby": "avatar-help",
            class: "peer sr-only",
            disabled: false,
          })
          .expect(label)
          .toHaveAttribute("for", "avatar")
          .expect(Locator.inside(label, Locator.tag("svg")))
          .toHaveCount(1);
        expect(s.get(picker).props?.["value"]).toBe("");
        s.expect(Locator.inside(Locator.className("relative"), picker)).toExist();
        expect(classTokensOf(s.get(label))).toEqual(LABEL_CLASS_TOKENS.toSorted());
      }),
    );
  });

  test("file を選ぶと、onSelect の message に File の一覧を載せて受ける", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(fileInputProbe(Submission.Idle()), {});
        s.change(picker, { files: [new File(["x"], "icon.png", { type: "image/png" })] })
          .expect(Locator.text("選んだ file: icon.png"))
          .toExist();
      }),
    );
  });

  test("送信中は input を無効にし、label を submittingLabel に替えて回る icon を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(fileInputProbe(Submission.Submitting()), {});
        s.expect(input)
          .toBeDisabled()
          .expect(label)
          .toHaveText("送信中")
          .expect(Locator.inside(label, Locator.className("animate-spin")))
          .toHaveCount(1);
      }),
    );
  });

  test("失敗の後は選べて、label は元の文言に戻る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(
          fileInputProbe(Submission.Rejected({ message: "送れませんでした" })),
          {},
        );
        s.expect(input).toHaveAttributes(ENABLED).expect(label).toHaveText("画像を選ぶ");
      }),
    );
  });
});
