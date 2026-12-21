import type { Option } from "effect";
import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { CircleAlert } from "lucide";

import { alertClassNames, alertVariants } from "../../shared/ui/class-names";
import { iconView } from "../../shared/ui/icon-view";
import { errorPageMessage, type ErrorPageReason } from "../auth-error-reason";

export const authErrorAlertView = <M>(
  h: Html.H<M>,
  maybeReason: Option.Option<ErrorPageReason>,
): View.Element<M> => {
  const message = errorPageMessage(maybeReason);
  return View.build(h.div.attr("role", "alert").class(alertVariants({ variant: "destructive" })), [
    iconView(h, CircleAlert),
    h.h1.class(alertClassNames.title).children(message.title),
    h.div.class(alertClassNames.description).children(message.description),
  ]);
};

export const authErrorView = <M>(
  h: Html.H<M>,
  maybeReason: Option.Option<ErrorPageReason>,
): View.Element<M> =>
  View.build(
    h.main.class(
      "flex min-h-svh flex-col items-center justify-center gap-6 bg-background p-6 md:p-10",
    ),
    [h.div.class("w-full max-w-sm").children(authErrorAlertView(h, maybeReason))],
  );
