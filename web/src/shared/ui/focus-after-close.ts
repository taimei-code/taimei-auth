import { Effect, Schema } from "effect";
import { Command, Update } from "foldkit";
import { defineTaggedUnion } from "foldkit/schema";

import { focusTarget } from "./focus-target";

export const FocusAfterClose = defineTaggedUnion({
  Opener: {},
  Element: { id: Schema.String },
});
export type FocusAfterClose = typeof FocusAfterClose.Type;

export const returnFocusToOpener: FocusAfterClose = FocusAfterClose.Opener();

export const moveFocusTo = (id: string): FocusAfterClose => FocusAfterClose.Element({ id });

export const focusingAfterCommandNamed = <Message, Requirements>(
  commandName: string,
  focusAfterClose: FocusAfterClose,
  commands: Update.Commands<Message, Requirements>,
): Update.Commands<Message, Requirements> =>
  FocusAfterClose.match(focusAfterClose, {
    Opener: () => commands,
    Element: ({ id }) =>
      commands.map((command) =>
        command.name === commandName
          ? Command.mapEffect(command, (effect) => Effect.tap(effect, () => focusTarget(id)))
          : command,
      ),
  });
