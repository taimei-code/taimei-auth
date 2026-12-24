import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { ACCOUNT_PAGE_TITLE_ID } from "../shared/ui/account-page-title-id";
import { asFocusTarget, focusTarget } from "../shared/ui/focus-target";

export const separatorView = <M>(
  h: Html.H<M>,
  spacing: "my-6" | "my-8" | "my-10",
): View.Element<M> => View.build(h.hr.class(spacing), []);

export const pageTitleView = <M>(
  h: Html.H<M>,
  title: string,
  description: string,
): View.Element<M> =>
  View.build(h.div, [
    asFocusTarget(h.h1, ACCOUNT_PAGE_TITLE_ID)
      .class("text-balance text-xl font-semibold tracking-tight")
      .children(title),
    h.p.class("mt-1 text-sm text-muted-foreground").children(description),
  ]);

export const accountPageHeaderView = <M>(
  h: Html.H<M>,
  title: string,
  description: string,
): View.Children<M, never> => [pageTitleView(h, title, description), separatorView(h, "my-6")];

export const listEmptyView = <M>(h: Html.H<M>, text: string): View.Element<M> =>
  View.build(h.p.class("text-sm text-muted-foreground"), [text]);

export const listFootnoteView = <M>(h: Html.H<M>, text: string): View.Element<M> =>
  View.build(h.p.class("mt-6 text-xs text-muted-foreground"), [text]);

export const focusPageTitle = focusTarget(ACCOUNT_PAGE_TITLE_ID);
