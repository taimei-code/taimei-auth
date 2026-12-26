import { Effect, Stream } from "effect";
import { Command, Component, Router } from "effect/ui";

import { ACCOUNT_PAGE_TITLE_ID } from "../shared/ui/account-page-title-id";

export class FocusPageTitle extends Command.Service<FocusPageTitle>()("app/FocusPageTitle", {
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(() => {
      document.getElementById(ACCOUNT_PAGE_TITLE_ID)?.focus();
      return Component.noop;
    }),
  );
}

export const settledNavigations = Stream.unwrap(
  Router.Router.useSync(({ settled }) =>
    Stream.filter(settled, ({ location, quiet }) => location.action !== "initial" && !quiet),
  ),
);
