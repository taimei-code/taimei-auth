import { Layer } from "effect";

import type { Wire } from "../../shared/__tests__/screen";
import { LeftPageSignal } from "../../shared/left-page-signal";
import { MfaChangesInFlight } from "../mfa-changes";

export const mfaServices = (api: Wire) =>
  Layer.mergeAll(api.layer, LeftPageSignal.layer, MfaChangesInFlight.layer);
