import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { textLinkClassName } from "../ui/class-names";
import { externalLinkView } from "../ui/external-link-view";
import { runScoped } from "./effect-ui-runners";

const LinkProbe = Html.component({
  name: "ExternalLinkProbe",
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => null,
  update: {},
  view: (h) => externalLinkView(h, { label: "アカウントを開く", href: "/account" }),
});

describe("externalLinkView", () => {
  test("rel=external の anchor を text link の class で描き、BrowserRouter に横取りさせない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LinkProbe, {});
        s.expect(HtmlLocator.role("link", { name: "アカウントを開く" })).toHaveAttributes({
          href: "/account",
          rel: "external",
          class: textLinkClassName,
        });
      }),
    );
  });
});
