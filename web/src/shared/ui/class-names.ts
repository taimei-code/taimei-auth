import { cva } from "class-variance-authority";

export const alertVariants = cva(
  "relative w-full rounded-lg border px-4 py-3 text-sm [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-4 [&>svg]:text-foreground [&>svg~*]:pl-7",
  {
    variants: {
      variant: {
        default: "bg-background text-foreground",
        destructive:
          "border-destructive/50 text-destructive dark:border-destructive [&>svg]:text-destructive",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export const alertClassNames = {
  title: "mb-1 font-medium leading-none tracking-tight",
  description: "text-sm [&_p]:leading-relaxed",
} as const;

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        ghost: "hover:bg-accent hover:text-accent-foreground",
      },
      size: {
        default: "min-h-control px-4 py-2",
        sm: "min-h-control-sm min-w-target rounded-md px-3 py-1.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        outline: "text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export const subtleLinkButtonClassName =
  "inline-flex min-h-target min-w-target items-center justify-center rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:pointer-events-none aria-disabled:opacity-50";

export const smallLinkButtonClassName =
  "inline-flex min-h-target min-w-target items-center justify-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-3 [&_svg]:shrink-0";

export const textLinkClassName =
  "rounded-sm font-medium text-foreground underline underline-offset-4 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const inputClassName =
  "flex min-h-control w-full rounded-md border border-input bg-background px-3 py-1.5 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

export const labelClassName =
  "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70";

export const cardClassNames = {
  root: "rounded-lg border bg-card text-card-foreground shadow-sm",
  header: "flex flex-col space-y-1.5 p-6",
  title: "text-balance text-2xl font-semibold leading-none tracking-tight",
  description: "text-sm text-muted-foreground",
  content: "p-6 pt-0",
  footer: "flex items-center p-6 pt-0",
} as const;

export const dialogClassNames = {
  overlay:
    "fixed inset-0 z-50 bg-black/80 transition-opacity duration-200 ease-out data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none",
  content:
    "fixed left-[50%] top-[50%] z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto border bg-background p-6 shadow-lg transition duration-200 ease-out data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 focus:outline-none motion-reduce:transition-none sm:rounded-lg",
  header: "flex flex-col space-y-1.5 px-6 text-center sm:pl-0 sm:text-left",
  footer: "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
  title: "text-balance text-lg font-semibold leading-none tracking-tight",
  description: "text-sm text-muted-foreground",
  close:
    "absolute right-2 top-2 inline-flex min-h-target min-w-target items-center justify-center rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:opacity-50 disabled:pointer-events-none",
} as const;

const GUTTER_FOR_FORMS_PLUGIN_CHEVRON = "pr-8";
const HEIGHT_FITTING_FORMS_PLUGIN_PY_2 = "min-h-control";

export const nativeSelectClassNames = {
  root: "block w-full truncate rounded-md border border-input bg-transparent pl-3 text-base text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:text-sm",
  height: HEIGHT_FITTING_FORMS_PLUGIN_PY_2,
  gutter: GUTTER_FOR_FORMS_PLUGIN_CHEVRON,
} as const;

export const avatarClassNames = {
  root: "relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full",
  image: "aspect-square h-full w-full",
  fallback: "flex h-full w-full items-center justify-center rounded-full bg-muted",
} as const;
