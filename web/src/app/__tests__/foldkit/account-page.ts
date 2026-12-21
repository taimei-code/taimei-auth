import { Option } from "effect";

import type { Model } from "../../account/foldkit/main";

export const maybePageOf = (model: Model) =>
  model.entry._tag === "Ready" && model.entry.screen._tag !== "NotFound"
    ? Option.some(model.entry.screen)
    : Option.none();
