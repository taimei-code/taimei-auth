import { Layer } from "effect";

import type { Wire } from "./screen";
import { LeftPageSignal } from "../left-page-signal";
import { SecurityChangesInFlight } from "../security-changes-in-flight";

export const securityServices = (api: Wire) =>
  Layer.mergeAll(api.layer, LeftPageSignal.layer, SecurityChangesInFlight.layer);
