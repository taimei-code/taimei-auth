import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { RouteHref } from "../route-href";
import { buttonLinkClassName } from "./button-view";
import { textLinkClassName } from "./class-names";

const CLASS_BY_LOOK = {
  text: textLinkClassName,
  button: buttonLinkClassName,
} as const;

export const routeLinkView = <M>(
  h: Html.H<M>,
  config: Readonly<{ label: string; href: RouteHref; look: keyof typeof CLASS_BY_LOOK }>,
): View.Element<M> =>
  View.build(h.a.attr("href", config.href).class(CLASS_BY_LOOK[config.look]), [config.label]);
