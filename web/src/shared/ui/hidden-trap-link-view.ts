import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export const hiddenTrapLinkView = <M>(
  h: Html.H<M>,
  config: Readonly<{ href: string }>,
): View.Element<M> =>
  View.build(
    h.a
      .attrs({ href: config.href, "aria-hidden": "true", tabindex: "-1" })
      .class("pointer-events-none absolute -left-[9999px] -top-[9999px]"),
    ["canary"],
  );
