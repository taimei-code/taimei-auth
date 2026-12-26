import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cn } from "../utils";
import { textLinkClassName } from "./class-names";

export const externalLinkView = <M>(
  h: Html.H<M>,
  config: Readonly<{ label: string; href: string; isStandalone?: boolean }>,
): View.Element<M> =>
  View.build(
    h.a
      .attrs({ href: config.href, rel: "external" })
      .class(
        cn(
          textLinkClassName,
          config.isStandalone === true && "inline-flex min-h-target items-center",
        ),
      ),
    [config.label],
  );
