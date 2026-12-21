import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { LoaderCircle, X, type IconNode } from "lucide";

const SVG_CHILD_TAGS = [
  "path",
  "circle",
  "line",
  "rect",
  "polyline",
  "polygon",
  "ellipse",
  "g",
] as const;

type SvgChildTag = (typeof SVG_CHILD_TAGS)[number];

const isSvgChildTag = (tag: string): tag is SvgChildTag =>
  SVG_CHILD_TAGS.some((childTag) => childTag === tag);

const LUCIDE_SVG_ATTRIBUTES: Readonly<Record<string, string>> = {
  xmlns: "http://www.w3.org/2000/svg",
  width: "24",
  height: "24",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "2",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
};

const SPIN_CLASS = "animate-spin motion-reduce:[animation-duration:6s]";

const attributesOf = (attributes: IconNode[number][1]): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, String(value)]));

const svgView = <M>(h: Html.H<M>, icon: IconNode, className?: string): View.Element<M> =>
  View.build(
    h.svg.attrs(LUCIDE_SVG_ATTRIBUTES).class(className),
    icon.flatMap(([tag, attributes]) =>
      isSvgChildTag(tag) ? [h[tag].attrs(attributesOf(attributes))] : [],
    ),
  );

export const iconView = <M>(h: Html.H<M>, icon: IconNode): View.Element<M> => svgView(h, icon);

export const spinnerView = <M>(h: Html.H<M>): View.Element<M> =>
  svgView(h, LoaderCircle, SPIN_CLASS);

export const closeIconView = <M>(h: Html.H<M>): View.Children<M, never> => [
  iconView(h, X),
  h.span.class("sr-only").children("閉じる"),
];

const statusView = <M>(
  h: Html.H<M>,
  label: string,
  classNames: Readonly<{ wrapper: string; icon: string }>,
): View.Element<M> =>
  View.build(h.div.class(classNames.wrapper).attrs({ role: "status", "aria-live": "polite" }), [
    svgView(h, LoaderCircle, `${classNames.icon} ${SPIN_CLASS} text-muted-foreground`),
    h.span.class("sr-only").children(label),
  ]);

export const loadingStatusView = <M>(h: Html.H<M>, label: string): View.Element<M> =>
  statusView(h, label, { wrapper: "flex justify-center py-6", icon: "size-5" });

export const fullScreenStatusView = <M>(h: Html.H<M>, label: string): View.Element<M> =>
  statusView(h, label, { wrapper: "flex min-h-svh items-center justify-center", icon: "size-6" });

export const listLoadingStatusView = <M>(h: Html.H<M>, label: string): View.Element<M> =>
  statusView(h, label, { wrapper: "flex justify-center py-12", icon: "size-6" });

export const dialogLoadingStatusView = <M>(h: Html.H<M>, label: string): View.Element<M> =>
  statusView(h, label, { wrapper: "flex justify-center py-8", icon: "size-5" });
