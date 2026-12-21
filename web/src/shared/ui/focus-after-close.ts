import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { focusTarget } from "./focus-target";

export const FocusAfterClose = UiSchema.TaggedEnum({
  Opener: {},
  Element: { id: Schema.String },
});
export type FocusAfterClose = typeof FocusAfterClose.Type;

export const returnFocusToOpener: FocusAfterClose = FocusAfterClose.Opener();

export const moveFocusTo = (id: string): FocusAfterClose => FocusAfterClose.Element({ id });

export const commandsAfterClose = (
  focusAfterClose: FocusAfterClose,
): ReadonlyArray<ReturnType<typeof focusTarget>> =>
  FocusAfterClose.match(focusAfterClose, {
    Opener: () => [],
    Element: ({ id }) => [focusTarget(id)],
  });
