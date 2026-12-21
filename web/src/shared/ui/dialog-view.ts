import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog, type DialogDismissReason } from "effect/ui/kit";

import { kitDialogClassNames } from "./class-names";
import { closeIconView } from "./icon-view";

export type DialogViewConfig<M> = Readonly<{
  key: string;
  open: boolean;
  title: string;
  description: string;
  body: View.Children<M, never>;
  isClosingBlocked: boolean;
  onRequestClose: M;
  onClosed: M;
}>;

type DialogEmitConfig<M> = Pick<
  DialogViewConfig<M>,
  "isClosingBlocked" | "onRequestClose" | "onClosed"
>;

export const dialogEmitsOf = <M>(config: DialogEmitConfig<M>) => ({
  RequestedOpen: (): M | undefined => undefined,
  RequestedClose: (_event: Readonly<{ reason: DialogDismissReason }>): M | undefined =>
    config.isClosingBlocked ? undefined : config.onRequestClose,
  Settled: ({ open }: Readonly<{ open: boolean }>): M | undefined =>
    open ? undefined : config.onClosed,
});

export const dialogView = <M>(h: Html.H<M>, config: DialogViewConfig<M>): View.Node<M> =>
  Dialog(h, {
    key: config.key,
    props: { open: config.open },
    onEmit: dialogEmitsOf(config),
    view: (dialog) =>
      View.build(h.div.class("contents"), [
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class(kitDialogClassNames.overlay)),
          dialog.popup(h.div.class(kitDialogClassNames.content)).children(
            h.div
              .class(kitDialogClassNames.header)
              .children(
                dialog.title(h.h2.class(kitDialogClassNames.title)).children(config.title),
                dialog
                  .description(h.p.class(kitDialogClassNames.description))
                  .children(config.description),
              ),
            config.body,
            dialog
              .close(h.button.class(kitDialogClassNames.close))
              .attr("disabled", config.isClosingBlocked ? "" : undefined)
              .children(closeIconView(h)),
          ),
        ),
      ]),
  });

export const dialogFooterView = <M>(
  h: Html.H<M>,
  children: View.Children<M, never>,
): View.Element<M> => View.build(h.div.class(kitDialogClassNames.footer), children);
