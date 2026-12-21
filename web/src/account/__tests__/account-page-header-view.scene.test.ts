import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { unavailableText } from "../../shared/failure-message";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import {
  accountPageHeaderView,
  listEmptyView,
  listFootnoteView,
  pageTitleView,
  separatorView,
} from "../account-page-header-view";
import { unavailableView, unselectedView } from "../current-company";

const PageHeaderProbe = Html.component({
  name: "PageHeaderProbe",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      h.header.children(accountPageHeaderView(h, "プロフィール", "名前とメールアドレス")),
      h.section.children(separatorView(h, "my-10")),
      h.nav.children(pageTitleView(h, "所属事業所", "所属する事業所の一覧と切り替え")),
      h.article.children(listEmptyView(h, "まだありません"), listFootnoteView(h, "補足")),
      h.aside.children(unavailableView(h, "Unexpected"), unselectedView(h)),
    ),
});

const inside = (tag: string, inner: Locator.Locator) => Locator.inside(Locator.tag(tag), inner);

describe("page の見出しと一覧の文", () => {
  test("見出しは、id を付けた h1 と説明の段落の後に、my-6 の区切りを置く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PageHeaderProbe, {});
        s.expect(HtmlLocator.role("heading", { level: 1, name: "プロフィール" }))
          .toHaveAttributes({
            id: ACCOUNT_PAGE_TITLE_ID,
            class: "text-balance text-xl font-semibold tracking-tight",
          })
          .expect(Locator.text("名前とメールアドレス"))
          .toHaveAttribute("class", "mt-1 text-sm text-muted-foreground")
          .expect(inside("header", Locator.tag("hr")))
          .toHaveAttribute("class", "my-6");
      }),
    );
  });

  test("見出しだけを描くと、区切りを置かない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PageHeaderProbe, {});
        s.expect(inside("nav", Locator.tag("h1")))
          .toHaveText("所属事業所")
          .expect(inside("nav", Locator.tag("hr")))
          .toBeAbsent();
      }),
    );
  });

  test("区切りは、渡した間隔の class の hr を描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PageHeaderProbe, {});
        s.expect(inside("section", Locator.tag("hr"))).toHaveAttribute("class", "my-10");
      }),
    );
  });

  test("一覧が空の文と脚注は、小さい灰色の段落で描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PageHeaderProbe, {});
        s.expect(Locator.text("まだありません"))
          .toHaveAttribute("class", "text-sm text-muted-foreground")
          .expect(Locator.text("補足"))
          .toHaveAttribute("class", "mt-6 text-xs text-muted-foreground");
      }),
    );
  });

  test("現在の事業所を取得できなかった文と、未選択の文は、一覧が空の文の形で描く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PageHeaderProbe, {});
        s.expect(inside("aside", Locator.tag("p")))
          .toHaveCount(2)
          .expect(Locator.text("事業所を選択してください"))
          .toHaveAttribute("class", "text-sm text-muted-foreground")
          .expect(
            Locator.text(unavailableText("事業所の情報を取得できませんでした。", "Unexpected")),
          )
          .toHaveAttribute("class", "text-sm text-muted-foreground");
      }),
    );
  });
});
