import { Layer } from "effect";

import type { Wire } from "./screen";
import { LeftPageSignal } from "../left-page-signal";

export const pageServices = (api: Wire) => Layer.merge(api.layer, LeftPageSignal.layer);
