import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { Banknote, CirclePlay, Database, icons, LoaderCircle, Upload } from "lucide";

import { iconView, spinnerView } from "../ui/icon-view";
import { runScoped } from "./effect-ui-runners";

const IconProbe = Html.component({
  name: "IconProbe",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(h.p.children(iconView(h, Upload)), h.section.children(spinnerView(h))),
});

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
};

const svgIn = (tag: string) => Locator.inside(Locator.tag(tag), Locator.tag("svg"));

describe("iconView と spinnerView", () => {
  test("lucide の icon を、読み上げから隠した svg とその子の要素で描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(IconProbe, {});
        s.expect(svgIn("p")).toHaveAttributes(LUCIDE_SVG);
        for (const tag of ["path", "polyline", "line"]) {
          s.expect(Locator.inside(svgIn("p"), Locator.tag(tag))).toHaveCount(1);
        }
        s.expect(Locator.inside(svgIn("p"), Locator.tag("path"))).toHaveAttribute(
          "d",
          "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
        );
      }),
    );
  });

  test("spinner は LoaderCircle を回る class で描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(IconProbe, {});
        s.expect(svgIn("section"))
          .toHaveAttributes({
            ...LUCIDE_SVG,
            class: "animate-spin motion-reduce:[animation-duration:6s]",
          })
          .expect(Locator.inside(svgIn("section"), Locator.tag("path")))
          .toHaveCount(LoaderCircle.length);
      }),
    );
  });

  test("circle・rect・polygon・ellipse の子の要素も描く", async () => {
    const Shapes = Html.component({
      name: "ShapesProbe",
      model: Schema.Null,
      message: UiSchema.TaggedEnum({}),
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.div.children(iconView(h, Banknote), iconView(h, CirclePlay), iconView(h, Database)),
    });
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Shapes, {});
        for (const [tag, count] of [
          ["rect", 1],
          ["circle", 2],
          ["polygon", 1],
          ["ellipse", 1],
        ] as const) {
          s.expect(Locator.inside(Locator.tag("svg"), Locator.tag(tag))).toHaveCount(count);
        }
      }),
    );
  });
});

describe("lucide の icon", () => {
  test("どの icon も、iconView が描く子の要素だけで書かれている", () => {
    const drawnTags = new Set([
      "path",
      "circle",
      "line",
      "rect",
      "polyline",
      "polygon",
      "ellipse",
      "g",
    ]);
    const undrawn = Object.entries(icons).flatMap(([name, icon]) =>
      icon.flatMap(([tag]) => (drawnTags.has(tag) ? [] : [`${name}: ${tag}`])),
    );
    expect(undrawn).toEqual([]);
  });
});
