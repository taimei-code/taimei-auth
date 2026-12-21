import { Effect } from "effect";
import { Dom } from "foldkit";

export const focusTarget = (id: string): Effect.Effect<void> =>
  Dom.focus(`#${id}`, { makeFocusable: true }).pipe(Effect.ignore);
