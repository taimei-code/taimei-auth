import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { textLinkClassName } from "./class-names";

export const externalLinkView = <M>(
  h: Html.H<M>,
  config: Readonly<{ label: string; href: string }>,
): View.Element<M> =>
  View.build(h.a.attrs({ href: config.href, rel: "external" }).class(textLinkClassName), [
    config.label,
  ]);
