import { Layer } from "effect";

import type { Wire } from "./screen";
import { LeftPageSignal } from "../left-page-signal";
import { ChangesInFlight } from "../changes-in-flight";

export const pageServices = (api: Wire) =>
  Layer.mergeAll(api.layer, LeftPageSignal.layer, ChangesInFlight.layer);
