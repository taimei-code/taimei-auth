import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { asFocusTarget } from "./focus-target";

export type SettingRow<M, R = never> = Readonly<{
  titleId: string;
  title: string;
  description: string;
  details: View.Children<M, R>;
  actions: View.Children<M, R>;
}>;

export const settingRowView = <M, R = never>(
  h: Html.H<M>,
  row: SettingRow<M, R>,
): View.Element<M, R> =>
  View.build(h.li.class("flex flex-wrap items-start justify-between gap-4 py-5 sm:flex-nowrap"), [
    View.build(h.div.class("min-w-0"), [
      asFocusTarget(h.h2, row.titleId).class("font-medium").children(row.title),
      h.p.class("mt-1 text-sm text-muted-foreground").children(row.description),
      row.details,
    ]),
    View.build(h.div.class("flex shrink-0 flex-wrap items-center gap-3"), [row.actions]),
  ]);
