import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { IconNode } from "lucide";

import { isSubmitting, Submission } from "../submission";
import { cn } from "../utils";
import { buttonVariants, smallLinkButtonClassName, subtleLinkButtonClassName } from "./class-names";
import { openerRef } from "./focus-target";
import { iconView, spinnerView } from "./icon-view";

const CLASS_BY_LOOK = {
  primary: `${buttonVariants({ variant: "default" })} w-full`,
  primaryInline: buttonVariants({ variant: "default" }),
  primarySmall: buttonVariants({ variant: "default", size: "sm" }),
  ghostSmall: buttonVariants({ variant: "ghost", size: "sm" }),
  outline: `${buttonVariants({ variant: "outline" })} w-full`,
  outlineInline: buttonVariants({ variant: "outline" }),
  destructive: buttonVariants({ variant: "destructive" }),
  navItem:
    "flex min-h-target w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
  outlineSmall: buttonVariants({ variant: "outline", size: "sm" }),
  listRow: cn(
    buttonVariants({ variant: "ghost" }),
    "w-full justify-between gap-3 whitespace-normal py-2 text-left font-normal disabled:text-muted-foreground disabled:opacity-100",
  ),
  subtleLink: subtleLinkButtonClassName,
  smallLink: smallLinkButtonClassName,
  skipLink: `${buttonVariants({ variant: "default" })} sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:px-4 focus:py-2`,
} as const satisfies Record<string, string>;

type ButtonLook = keyof typeof CLASS_BY_LOOK;

export const buttonLinkClassName = CLASS_BY_LOOK.primary;

type SubmitValue = Readonly<{ name: string; value: string }>;

export type ButtonViewConfig<M> = Readonly<{
  label: string;
  accessibleNamePrefix?: string;
  describedBy?: string;
  type: "button" | "submit";
  look: ButtonLook;
  submission: Submission;
  isBlocked: boolean;
  onClick?: M;
  icon?: IconNode;
  submitValue?: SubmitValue;
  note?: string;
  submittingLabel?: string;
  openerName?: string;
}>;

const labelContentOf = <M>(h: Html.H<M>, config: ButtonViewConfig<M>): View.Children<M, never> =>
  config.look === "listRow"
    ? [
        h.span.class("min-w-0 break-all").children(config.label),
        config.note !== undefined && h.span.class("shrink-0 text-xs").children(config.note),
      ]
    : [isSubmitting(config.submission) ? (config.submittingLabel ?? config.label) : config.label];

const leadingIconOf = <M>(
  h: Html.H<M>,
  submission: Submission,
  icon: IconNode | undefined,
): View.Element<M> | undefined =>
  isSubmitting(submission) ? spinnerView(h) : icon && iconView(h, icon);

export const buttonView = <M>(h: Html.H<M>, config: ButtonViewConfig<M>): View.Element<M> =>
  View.build(
    Button(h, {
      element:
        config.openerName === undefined ? h.button : h.button.ref(openerRef(config.openerName)),
      props: {
        type: config.type,
        disabled: config.isBlocked || isSubmitting(config.submission),
        focusableWhenDisabled: !(config.submitValue !== undefined && config.isBlocked),
      },
      onPress: config.onClick,
    })
      .class(CLASS_BY_LOOK[config.look])
      .attrs({
        "aria-describedby": config.describedBy,
        name: config.submitValue?.name,
        value: config.submitValue?.value,
      }),
    [
      leadingIconOf(h, config.submission, config.icon),
      config.accessibleNamePrefix !== undefined &&
        h.span.class("sr-only").children(config.accessibleNamePrefix),
      labelContentOf(h, config),
    ],
  );

export const skipLinkView = <M>(h: Html.H<M>, onClick: M): View.Element<M> =>
  buttonView(h, {
    label: "本文へ移動",
    type: "button",
    look: "skipLink",
    submission: Submission.Idle(),
    isBlocked: false,
    onClick,
  });

export const buttonLinkView = <M>(
  h: Html.H<M>,
  config: Readonly<{ label: string; href: string }>,
): View.Element<M> =>
  View.build(h.a.attr("href", config.href).class(buttonLinkClassName), [config.label]);
