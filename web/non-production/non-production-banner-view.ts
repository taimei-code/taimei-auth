import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export const nonProductionBannerView = <M>(h: Html.H<M>): View.Element<M> =>
  View.build(h.header.class("bg-primary px-6 py-2 text-sm text-primary-foreground"), [
    h.p.children(
      h.strong.class("font-semibold").children("本番以外の環境"),
      "の画面です。本番の auth ホストにはありません。",
    ),
  ]);
