import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export const alertTextView = <M>(h: Html.H<M>, text: string): View.Element<M> =>
  View.build(h.p.attr("role", "alert").class("text-sm text-destructive"), [text]);
