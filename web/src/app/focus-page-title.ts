import { Effect, Schema, Stream } from "effect";
import { Command, Component, Router } from "effect/ui";

import { ACCOUNT_PAGE_TITLE_ID } from "../shared/ui/account-page-title-id";

export class FocusPageTitle extends Command.Service<FocusPageTitle>()("app/FocusPageTitle", {
  args: { keepsScroll: Schema.Boolean },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(({ keepsScroll }) =>
    Effect.sync(() => {
      document.getElementById(ACCOUNT_PAGE_TITLE_ID)?.focus({ preventScroll: keepsScroll });
      return Component.noop;
    }),
  );
}

const lastFocusedElement = Effect.gen(function* () {
  let last: Node | undefined;
  const remember = ({ target }: FocusEvent) => {
    last = target instanceof Node ? target : undefined;
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => document.addEventListener("focusin", remember)),
    () => Effect.sync(() => document.removeEventListener("focusin", remember)),
  );
  return () => last;
});

const CHANGED_PAGE_SHOWS_WITHIN = "50 millis";

export class RestorePageTitleFocus extends Command.Service<RestorePageTitleFocus>()(
  "app/RestorePageTitleFocus",
  { success: Component.Noop },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lastFocused = yield* lastFocusedElement;
      return () =>
        Effect.map(Effect.sleep(CHANGED_PAGE_SHOWS_WITHIN), () => {
          if (document.activeElement === document.body && lastFocused()?.isConnected === false) {
            document.getElementById(ACCOUNT_PAGE_TITLE_ID)?.focus({ preventScroll: true });
          }
          return Component.noop;
        });
    }),
  );
}

export const settledNavigations = Stream.unwrap(
  Router.Router.useSync(({ settled }) =>
    Stream.filter(settled, ({ location, quiet }) => location.action !== "initial" && !quiet),
  ),
);
