import { Effect } from "effect";
import { Dom } from "foldkit";

export const focusField = (id: string): Effect.Effect<void> =>
  Dom.focus(`#${id}`).pipe(Effect.ignore);
