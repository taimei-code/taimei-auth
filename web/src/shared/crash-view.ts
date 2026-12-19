import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export const crashView = (_failure: unknown, h: Html.H<never>): View.Element<never> =>
  View.build(h.main.class("p-2"), [
    h.h1
      .class("text-base font-semibold")
      .children("問題が発生しました。ページを再読み込みしてください。"),
  ]);
