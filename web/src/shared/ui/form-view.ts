import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

const REQUIRED_MARK_EXPLANATION = "* は必須の項目です。";

export type FormLayout =
  | "space-y-3"
  | "space-y-4"
  | "space-y-5"
  | "max-w-md space-y-4"
  | "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end";

export const formView = <M>(
  h: Html.H<M>,
  config: Readonly<{
    onSubmit: M;
    layout: FormLayout;
    ariaLabel?: string;
    children: View.Children<M, never>;
  }>,
): View.Element<M> =>
  View.build(
    h.form
      .attrs({ novalidate: "", "aria-label": config.ariaLabel })
      .class(config.layout)
      .on("submit", config.onSubmit),
    [
      h.p
        .class("w-full basis-full text-xs text-muted-foreground")
        .children(REQUIRED_MARK_EXPLANATION),
      config.children,
    ],
  );
